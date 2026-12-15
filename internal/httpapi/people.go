package httpapi

import (
	"cmp"
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"slices"
	"strconv"
	"time"

	"github.com/davepintodev/marquee/internal/catalog"
	"github.com/davepintodev/marquee/internal/metadata"
)

const (
	personFresh = 24 * time.Hour
	// A score from fewer voters says more about the voters than the title.
	minScoreVotes = 100
	maxCredits    = 60
)

// TMDB's genres for news, reality and talk shows, where an actor turns up as a guest rather than a role.
var guestGenres = []int{10763, 10764, 10767}

var asSelf = regexp.MustCompile(`(?i)^\s*(self|himself|herself|themselves|themself)\b|\barchive (footage|sound)\b`)

// A series the person is in for fewer episodes was a guest spot, not something they are known for.
const minEpisodes = 2

type personFacts struct {
	PersonID     int    `json:"personId"`
	Name         string `json:"name"`
	Biography    string `json:"biography"`
	ProfilePath  string `json:"profilePath,omitempty"`
	KnownFor     string `json:"knownFor,omitempty"`
	Birthday     string `json:"birthday,omitempty"`
	Deathday     string `json:"deathday,omitempty"`
	PlaceOfBirth string `json:"placeOfBirth,omitempty"`
}

// personDoc is what is kept between requests; whether a credit is in the library is read when it is served.
type personDoc struct {
	personFacts
	Credits []creditDoc `json:"credits"`
}

type creditDoc struct {
	Title     metadata.Summary `json:"title"`
	Character string           `json:"character"`
	Score     *float64         `json:"score,omitempty"`
}

type creditJSON struct {
	Title     summaryJSON `json:"title"`
	Character string      `json:"character"`
	Score     *float64    `json:"score,omitempty"`
}

type personJSON struct {
	personFacts
	Credits []creditJSON `json:"credits"`
}

func (a *api) person(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.Atoi(r.PathValue("personId"))
	if err != nil || id < 1 {
		fail(w, http.StatusNotFound, "no such person")
		return
	}
	key := "person/" + strconv.Itoa(id)
	defer a.abouts.Lock(key)()

	body, at, found, err := a.Catalog.CachedList(r.Context(), key)
	if err != nil {
		a.internal(w, r, err)
		return
	}
	var kept personDoc
	if found && json.Unmarshal(body, &kept) != nil {
		found = false
	}
	if found && a.Now().Sub(at) < personFresh {
		a.writePerson(w, r, kept)
		return
	}

	p, err := a.TMDB.Person(r.Context(), id)
	switch {
	case err != nil && found:
		a.writePerson(w, r, kept)
		return
	case errors.Is(err, metadata.ErrNotFound):
		fail(w, http.StatusNotFound, "TMDB has no such person")
		return
	case err != nil:
		a.upstream(w, r, err)
		return
	}
	doc := personDocOf(p)
	if p.ProfilePath != "" {
		if err := a.Catalog.RememberPeople(r.Context(), []catalog.PersonPhoto{{ID: id, Path: p.ProfilePath}}); err != nil {
			a.internal(w, r, err)
			return
		}
	}
	titles := make([]metadata.Summary, 0, len(doc.Credits))
	for _, c := range doc.Credits {
		titles = append(titles, c.Title)
	}
	a.rememberImages(r.Context(), titles)
	if body, err := json.Marshal(doc); err == nil {
		if err := a.Catalog.RememberList(r.Context(), key, body); err != nil {
			a.Log.Warn("could not keep a person", "person", id, "err", err)
		}
	}
	a.writePerson(w, r, doc)
}

// personDocOf keeps the credits worth showing, best rated first.
func personDocOf(p metadata.Person) personDoc {
	doc := personDoc{personFacts: personFacts{
		PersonID: p.ID, Name: p.Name, Biography: p.Biography, KnownFor: p.Department,
		Birthday: p.Birthday, Deathday: p.Deathday, PlaceOfBirth: p.PlaceOfBirth,
	}, Credits: []creditDoc{}}
	if p.ProfilePath != "" {
		doc.ProfilePath = "/api/people/" + strconv.Itoa(p.ID) + "/image"
	}
	type ranked struct {
		creditDoc
		votes int
	}
	// TMDB lists a series once for each character, each with its own share of the episodes.
	episodes := map[int]int{}
	for _, c := range p.Credits {
		if c.Kind == "series" {
			episodes[c.TMDBID] += c.Episodes
		}
	}
	var all []ranked
	seen := map[string]bool{}
	for _, c := range p.Credits {
		id := catalog.TitleID(c.Kind, c.TMDBID)
		if seen[id] || c.Title == "" || c.PosterPath == "" || asSelf.MatchString(c.Character) || (c.Kind == "series" && episodes[c.TMDBID] < minEpisodes) ||
			slices.ContainsFunc(c.GenreIDs, func(g int) bool { return slices.Contains(guestGenres, g) }) {
			continue
		}
		seen[id] = true
		rc := ranked{creditDoc{Title: c.Summary, Character: c.Character}, c.Votes}
		if c.Votes >= minScoreVotes {
			s := oneDecimal(c.Score)
			rc.Score = &s
		}
		all = append(all, rc)
	}
	slices.SortStableFunc(all, func(x, y ranked) int {
		if (x.Score == nil) != (y.Score == nil) {
			if x.Score != nil {
				return -1
			}
			return 1
		}
		if x.Score != nil && *x.Score != *y.Score {
			return cmp.Compare(*y.Score, *x.Score)
		}
		return cmp.Compare(y.votes, x.votes)
	})
	for _, c := range all[:min(len(all), maxCredits)] {
		doc.Credits = append(doc.Credits, c.creditDoc)
	}
	return doc
}

func (a *api) writePerson(w http.ResponseWriter, r *http.Request, doc personDoc) {
	titles := make([]metadata.Summary, 0, len(doc.Credits))
	for _, c := range doc.Credits {
		titles = append(titles, c.Title)
	}
	library, err := a.libraryOf(r, titles)
	if err != nil {
		a.internal(w, r, err)
		return
	}
	out := personJSON{personFacts: doc.personFacts, Credits: make([]creditJSON, 0, len(doc.Credits))}
	for _, c := range doc.Credits {
		out.Credits = append(out.Credits, creditJSON{Title: fromTMDB(c.Title, library), Character: c.Character, Score: c.Score})
	}
	writeJSON(w, http.StatusOK, out)
}
