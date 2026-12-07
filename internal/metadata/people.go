package metadata

import (
	"context"
	"net/url"
	"strconv"
)

// CastCredit is one title a person is listed in as cast.
type CastCredit struct {
	Summary
	Character string
	Score     float64
	Votes     int
	GenreIDs  []int
	// Episodes is how many episodes of a series the person is in; 0 for a movie.
	Episodes int
}

// Person is a person's facts and every title TMDB lists them in as cast, in TMDB's order.
type Person struct {
	ID                                       int
	Name, Biography, ProfilePath, Department string
	Birthday, Deathday, PlaceOfBirth         string // dates are YYYY-MM-DD; empty when TMDB gives none
	Credits                                  []CastCredit
}

// Person fetches a person and their cast credits in one request.
func (c *Client) Person(ctx context.Context, id int) (Person, error) {
	var r struct {
		ID           int     `json:"id"`
		Name         string  `json:"name"`
		Biography    string  `json:"biography"`
		ProfilePath  *string `json:"profile_path"`
		Department   string  `json:"known_for_department"`
		Birthday     *string `json:"birthday"`
		Deathday     *string `json:"deathday"`
		PlaceOfBirth *string `json:"place_of_birth"`
		Credits      struct {
			Cast []struct {
				rawTitle
				Character   string  `json:"character"`
				VoteAverage float64 `json:"vote_average"`
				VoteCount   int     `json:"vote_count"`
				GenreIDs    []int   `json:"genre_ids"`
				Episodes    int     `json:"episode_count"`
			} `json:"cast"`
		} `json:"combined_credits"`
	}
	q := url.Values{"append_to_response": {"combined_credits"}}
	if err := c.getJSON(ctx, "/person/"+strconv.Itoa(id), q, &r); err != nil {
		return Person{}, err
	}
	str := func(s *string) string {
		if s == nil {
			return ""
		}
		return *s
	}
	p := Person{
		ID: r.ID, Name: r.Name, Biography: r.Biography, ProfilePath: str(r.ProfilePath), Department: r.Department,
		Birthday: dayOf(str(r.Birthday)), Deathday: dayOf(str(r.Deathday)), PlaceOfBirth: str(r.PlaceOfBirth),
		Credits: []CastCredit{},
	}
	for _, m := range r.Credits.Cast {
		kind, ok := kindOf(m.MediaType)
		if !ok {
			continue
		}
		p.Credits = append(p.Credits, CastCredit{Summary: m.summary(kind), Character: m.Character, Score: m.VoteAverage, Votes: m.VoteCount, GenreIDs: m.GenreIDs, Episodes: m.Episodes})
	}
	return p, nil
}
