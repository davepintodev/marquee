package metadata

import (
	"context"
	"net/url"
	"strconv"
	"time"
)

const (
	maxCast    = 20
	maxSimilar = 6
)

// Credit is one cast member in billing order.
type Credit struct {
	PersonID    int
	Name        string
	Character   string
	ProfilePath string // TMDB file path, empty when TMDB has no photo
}

// About is what the details screen shows beyond the title itself.
type About struct {
	Genres         []string
	RuntimeMinutes int // 0 when TMDB gives none; an episode's for a series
	Status         string
	Language       string
	// Score and Votes are TMDB's own rating; Votes is 0 when nobody has voted yet.
	Score   float64
	Votes   int
	IMDbID  string
	Cast    []Credit
	Similar []Summary
	// ReleaseDate is a movie's primary release date; DigitalDate the earliest digital release (TMDB type 4) of any
	// country. Both are YYYY-MM-DD, or empty when TMDB gives none, and a series has neither.
	ReleaseDate, DigitalDate string
	// TrailerKey is the YouTube id of the best trailer; empty when TMDB lists none.
	TrailerKey string
}

// digitalRelease is the type TMDB gives a release on a digital platform.
const digitalRelease = 4

// About fetches a title's facts, cast and recommended titles in one request.
func (c *Client) About(ctx context.Context, kind string, id int) (About, error) {
	var r struct {
		rawTitle
		Genres []struct {
			Name string `json:"name"`
		} `json:"genres"`
		Runtime int `json:"runtime"`
		// TMDB leaves a series' episode_run_time empty for many shows; its latest episode knows.
		LastEpisode struct {
			Runtime int `json:"runtime"`
		} `json:"last_episode_to_air"`
		Status          string `json:"status"`
		OriginalLang    string `json:"original_language"`
		SpokenLanguages []struct {
			Code string `json:"iso_639_1"`
			Name string `json:"english_name"`
		} `json:"spoken_languages"`
		VoteAverage float64 `json:"vote_average"`
		VoteCount   int     `json:"vote_count"`
		Credits     struct {
			Cast []struct {
				ID          int     `json:"id"`
				Name        string  `json:"name"`
				Character   string  `json:"character"`
				ProfilePath *string `json:"profile_path"`
			} `json:"cast"`
		} `json:"credits"`
		Recommendations struct {
			Results []rawTitle `json:"results"`
		} `json:"recommendations"`
		ReleaseDates struct {
			Results []struct {
				Dates []struct {
					Type int    `json:"type"`
					Date string `json:"release_date"`
				} `json:"release_dates"`
			} `json:"results"`
		} `json:"release_dates"`
		Videos struct {
			Results []struct {
				Key      string `json:"key"`
				Site     string `json:"site"`
				Type     string `json:"type"`
				Official bool   `json:"official"`
			} `json:"results"`
		} `json:"videos"`
	}
	extras := "credits,recommendations,external_ids,videos"
	if kind == "movie" {
		extras += ",release_dates"
	}
	q := url.Values{"append_to_response": {extras}}
	if err := c.getJSON(ctx, "/"+apiKind(kind)+"/"+strconv.Itoa(id), q, &r); err != nil {
		return About{}, err
	}
	a := About{Status: r.Status, Score: r.VoteAverage, Votes: r.VoteCount, Genres: []string{}}
	for _, g := range r.Genres {
		a.Genres = append(a.Genres, g.Name)
	}
	if kind == "movie" {
		a.ReleaseDate = dayOf(r.ReleaseDate)
		for _, c := range r.ReleaseDates.Results {
			for _, d := range c.Dates {
				if day := dayOf(d.Date); d.Type == digitalRelease && day != "" && (a.DigitalDate == "" || day < a.DigitalDate) {
					a.DigitalDate = day
				}
			}
		}
	}
	// An official trailer beats a fan upload; TMDB lists other kinds (teasers, clips) and other sites too.
	officialTrailer := false
	for _, v := range r.Videos.Results {
		if v.Site != "YouTube" || v.Type != "Trailer" || v.Key == "" {
			continue
		}
		if a.TrailerKey == "" || (v.Official && !officialTrailer) {
			a.TrailerKey, officialTrailer = v.Key, v.Official
		}
	}
	a.RuntimeMinutes = max(r.Runtime, r.LastEpisode.Runtime)
	for _, l := range r.SpokenLanguages {
		if l.Code == r.OriginalLang {
			a.Language = l.Name
		}
	}
	if r.ExternalIDs.IMDbID != nil {
		a.IMDbID = *r.ExternalIDs.IMDbID
	}
	for _, m := range r.Credits.Cast {
		if len(a.Cast) == maxCast {
			break
		}
		cr := Credit{PersonID: m.ID, Name: m.Name, Character: m.Character}
		if m.ProfilePath != nil {
			cr.ProfilePath = *m.ProfilePath
		}
		a.Cast = append(a.Cast, cr)
	}
	// TMDB's /recommendations also lists unannounced stubs with no title or poster.
	for _, s := range r.Recommendations.Results {
		if len(a.Similar) == maxSimilar {
			break
		}
		if sum := s.summary(kind); sum.Title != "" && sum.PosterPath != "" {
			a.Similar = append(a.Similar, sum)
		}
	}
	return a, nil
}

// dayOf is the date part of TMDB's "2021-09-15" or "2021-09-15T00:00:00.000Z", or "" when it is neither.
func dayOf(s string) string {
	if len(s) < len(time.DateOnly) {
		return ""
	}
	if _, err := time.Parse(time.DateOnly, s[:len(time.DateOnly)]); err != nil {
		return ""
	}
	return s[:len(time.DateOnly)]
}
