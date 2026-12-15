package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"math"
	"net/http"
	"strconv"
	"time"

	"github.com/davepintodev/marquee/internal/catalog"
	"github.com/davepintodev/marquee/internal/metadata"
	"github.com/davepintodev/marquee/internal/omdb"
)

// Scorer is the part of the OMDb client the API uses.
type Scorer interface {
	Scores(ctx context.Context, imdbID string) (omdb.Scores, error)
}

// aboutFresh is how long a title's details are served without asking TMDB
// or OMDb again; OMDb's free tier allows a thousand calls a day.
const aboutFresh = 24 * time.Hour

// scoresRetry is how soon a title whose OMDb scores were refused (key or
// quota) is fetched again; the rest of it is served from the cache meanwhile.
const scoresRetry = 15 * time.Minute

type ratingJSON struct {
	Source string  `json:"source"`
	Score  float64 `json:"score"`
	Scale  int     `json:"scale"`
	Votes  *int    `json:"votes,omitempty"`
}

type castJSON struct {
	PersonID    int    `json:"personId"`
	Name        string `json:"name"`
	Character   string `json:"character"`
	ProfilePath string `json:"profilePath,omitempty"`
}

type aboutFacts struct {
	Ratings        []ratingJSON `json:"ratings"`
	Genres         []string     `json:"genres"`
	RuntimeMinutes int          `json:"runtimeMinutes,omitempty"`
	Status         string       `json:"status,omitempty"`
	Language       string       `json:"language,omitempty"`
	Cast           []castJSON   `json:"cast"`
	TrailerKey     string       `json:"trailerKey,omitempty"`
}

type availabilityJSON struct {
	State string `json:"state"`
	Since string `json:"since,omitempty"`
}

// cinemaWindow is how long after its release a movie with no digital date is still taken to be in the cinemas;
// TMDB lacks digital dates for most old films, which are not "in cinemas only".
const cinemaWindow = 365 * 24 * time.Hour

// aboutRev is bumped when aboutDoc gains something an older kept copy lacks, so that copy is fetched again.
const aboutRev = 3

// aboutDoc is what is kept between requests. Similar titles stay TMDB's
// summaries: whether one is in the library is read when it is served.
type aboutDoc struct {
	aboutFacts
	Similar []metadata.Summary `json:"similar"`
	// ScoresPending marks a copy kept without OMDb's scores because OMDb refused; it is fetched again sooner.
	ScoresPending bool `json:"scoresPending,omitempty"`
	Rev           int  `json:"rev,omitempty"`
	// ReleaseDate and DigitalDate are a movie's; its availability is worked out from them when served, not kept.
	ReleaseDate string `json:"releaseDate,omitempty"`
	DigitalDate string `json:"digitalDate,omitempty"`
	Movie       bool   `json:"movie,omitempty"`
}

type aboutJSON struct {
	aboutFacts
	Availability  *availabilityJSON `json:"availability,omitempty"`
	NotInterested bool              `json:"notInterested"`
	Similar       []summaryJSON     `json:"similar"`
}

func availabilityAt(d aboutDoc, now time.Time) *availabilityJSON {
	if !d.Movie {
		return nil
	}
	today := now.UTC().Format(time.DateOnly)
	switch {
	case d.DigitalDate != "" && d.DigitalDate <= today:
		return &availabilityJSON{State: "streaming", Since: d.DigitalDate}
	case d.ReleaseDate == "" || d.ReleaseDate > today:
		return &availabilityJSON{State: "unreleased"}
	case d.ReleaseDate >= now.UTC().Add(-cinemaWindow).Format(time.DateOnly) || d.DigitalDate != "":
		return &availabilityJSON{State: "cinemas"}
	}
	return nil
}

func oneDecimal(x float64) float64 { return math.Round(x*10) / 10 }

func (a *api) about(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	kind, tmdbID, ok := parseTitleID(id)
	if !ok {
		fail(w, http.StatusNotFound, "no such title")
		return
	}
	// Opening a title twice at once fetches it once.
	defer a.abouts.Lock(id)()

	body, at, found, err := a.Catalog.CachedAbout(r.Context(), id)
	if err != nil {
		a.internal(w, r, err)
		return
	}
	var kept aboutDoc
	if found && json.Unmarshal(body, &kept) != nil {
		found = false
	}
	fresh := aboutFresh
	if kept.ScoresPending {
		fresh = scoresRetry
	}
	if found && kept.Rev >= aboutRev && a.Now().Sub(at) < fresh {
		a.writeAbout(w, r, id, kept)
		return
	}

	doc, photos, outcome, err := a.fetchAbout(r, kind, tmdbID)
	if err != nil {
		if found {
			a.writeAbout(w, r, id, kept)
			return
		}
		a.upstream(w, r, err)
		return
	}
	switch outcome {
	case scoresMissing:
		// OMDb did not answer: its scores stay as they were, and it is asked again next time.
		doc.Ratings = withKept(doc.Ratings, kept.Ratings)
		a.writeAbout(w, r, id, doc)
		return
	case scoresRefused:
		doc.Ratings = withKept(doc.Ratings, kept.Ratings)
		doc.ScoresPending = true
	}
	if err := a.keepAbout(r, id, doc, photos); err != nil {
		a.internal(w, r, err)
		return
	}
	a.writeAbout(w, r, id, doc)
}

// withKept adds the scores of other services from an earlier copy to what TMDB just said.
func withKept(fresh, earlier []ratingJSON) []ratingJSON {
	for _, r := range earlier {
		if r.Source != "tmdb" {
			fresh = append(fresh, r)
		}
	}
	return fresh
}

// scoresOutcome says how the OMDb half of a fetch went.
type scoresOutcome int

const (
	scoresDone    scoresOutcome = iota // answered, or not asked, or the title is not OMDb's: nothing more to ask
	scoresMissing                      // no usable answer: nothing is cached, OMDb is asked again next time
	scoresRefused                      // key or quota refused: cached without scores, asked again soon
)

type scoresAnswer struct {
	imdbID string
	scores omdb.Scores
	err    error
}

// fetchAbout asks TMDB and, when it is set up, OMDb. With the IMDb id
// already in the library both are asked at once; otherwise OMDb waits for
// the id TMDB gives.
func (a *api) fetchAbout(r *http.Request, kind string, tmdbID int) (doc aboutDoc, photos []catalog.PersonPhoto, outcome scoresOutcome, err error) {
	scorer := a.lv().OMDb
	var early chan scoresAnswer
	if scorer != nil {
		if imdbID, found, err := a.Catalog.IMDbID(r.Context(), catalog.TitleID(kind, tmdbID)); err == nil && found && imdbID != "" {
			early = make(chan scoresAnswer, 1)
			go func() {
				s, err := scorer.Scores(r.Context(), imdbID)
				early <- scoresAnswer{imdbID, s, err}
			}()
		}
	}
	m, err := a.TMDB.About(r.Context(), kind, tmdbID)
	if err != nil {
		return aboutDoc{}, nil, scoresDone, err
	}
	doc = aboutDoc{
		aboutFacts: aboutFacts{
			Ratings: []ratingJSON{}, Genres: m.Genres, RuntimeMinutes: m.RuntimeMinutes, Status: m.Status, Language: m.Language,
			Cast: []castJSON{}, TrailerKey: m.TrailerKey,
		},
		Similar: m.Similar, Rev: aboutRev, Movie: kind == "movie", ReleaseDate: m.ReleaseDate, DigitalDate: m.DigitalDate,
	}
	if doc.Similar == nil {
		doc.Similar = []metadata.Summary{}
	}
	if m.Votes > 0 {
		doc.Ratings = append(doc.Ratings, ratingJSON{Source: "tmdb", Score: oneDecimal(m.Score), Scale: 10, Votes: &m.Votes})
	}
	for _, c := range m.Cast {
		cj := castJSON{PersonID: c.PersonID, Name: c.Name, Character: c.Character}
		if c.ProfilePath != "" {
			cj.ProfilePath = "/api/people/" + strconv.Itoa(c.PersonID) + "/image"
			photos = append(photos, catalog.PersonPhoto{ID: c.PersonID, Path: c.ProfilePath})
		}
		doc.Cast = append(doc.Cast, cj)
	}
	if scorer != nil && m.IMDbID != "" {
		var s omdb.Scores
		var err error
		var an scoresAnswer
		if early != nil {
			an = <-early
		}
		if early != nil && an.imdbID == m.IMDbID {
			s, err = an.scores, an.err
		} else {
			s, err = scorer.Scores(r.Context(), m.IMDbID)
		}
		switch {
		case errors.Is(err, omdb.ErrNotFound):
			// OMDb answered: it has no scores for this title.
		case errors.Is(err, omdb.ErrRefused):
			a.Log.Warn("omdb refused the key or the daily limit; the scores are TMDB's alone for now", "path", r.URL.Path)
			outcome = scoresRefused
		case err != nil:
			a.Log.Warn("omdb is not answering; the scores are TMDB's alone", "path", r.URL.Path)
			outcome = scoresMissing
		default:
			if s.IMDb > 0 {
				votes := s.IMDbVotes
				rate := ratingJSON{Source: "imdb", Score: s.IMDb, Scale: 10}
				if votes > 0 {
					rate.Votes = &votes
				}
				doc.Ratings = append(doc.Ratings, rate)
			}
			if s.RottenTomatoes != nil {
				doc.Ratings = append(doc.Ratings, ratingJSON{Source: "rotten_tomatoes", Score: float64(*s.RottenTomatoes), Scale: 100})
			}
		}
	}
	a.rememberImages(r.Context(), doc.Similar)
	return doc, photos, outcome, nil
}

func (a *api) keepAbout(r *http.Request, id string, doc aboutDoc, photos []catalog.PersonPhoto) error {
	body, err := json.Marshal(doc)
	if err != nil {
		return err
	}
	return a.Catalog.RememberAbout(r.Context(), id, body, photos)
}

func (a *api) writeAbout(w http.ResponseWriter, r *http.Request, id string, doc aboutDoc) {
	library, err := a.libraryOf(r, doc.Similar, id)
	if err != nil {
		a.internal(w, r, err)
		return
	}
	hidden, err := a.Catalog.HiddenTitles(r.Context())
	if err != nil {
		a.internal(w, r, err)
		return
	}
	_, owned := library[id]
	out := aboutJSON{aboutFacts: doc.aboutFacts, Availability: availabilityAt(doc, a.Now()), NotInterested: hidden[id] && !owned, Similar: make([]summaryJSON, 0, len(doc.Similar))}
	for _, m := range doc.Similar {
		out.Similar = append(out.Similar, fromTMDB(m, library))
	}
	writeJSON(w, http.StatusOK, out)
}

func (a *api) personImage(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.Atoi(r.PathValue("personId"))
	if err != nil || id < 1 {
		fail(w, http.StatusNotFound, "no such image")
		return
	}
	size, ok := metadata.ImageSize("profile", r.URL.Query()["w"])
	if !ok {
		fail(w, http.StatusBadRequest, "w is not a size marquee serves for a photo")
		return
	}
	path, found, err := a.Catalog.PersonPhotoPath(r.Context(), id)
	if err != nil {
		a.internal(w, r, err)
		return
	}
	if !found {
		fail(w, http.StatusNotFound, "no such image")
		return
	}
	a.serveImage(w, r, size, path)
}
