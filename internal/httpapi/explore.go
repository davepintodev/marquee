package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/davepintodev/marquee/internal/catalog"
	"github.com/davepintodev/marquee/internal/metadata"
)

const (
	shelfSize    = 20
	becauseSeeds = 4
	// A recent digital release is one from the last streamingDays; a series
	// with an episode in the last newSeasonDays and a first one at least
	// newSeasonAge ago is back with a new season.
	streamingDays = 60
	newSeasonDays = 30
	newSeasonAge  = 90
	// TMDB's digital release type, which only a region's releases carry.
	digitalRelease = "4"
	releaseRegion  = "US"
)

// How long a list from TMDB is served without asking again: what changes
// within hours is kept shorter than what changes within days.
const (
	trendingFresh = 6 * time.Hour
	releaseFresh  = 6 * time.Hour
	seasonFresh   = 12 * time.Hour
	rankedFresh   = 24 * time.Hour
)

type listSpec struct {
	key   string
	fresh time.Duration
	fetch func(ctx context.Context) ([]metadata.Summary, error)
}

type shelfSpec struct {
	id, label string
	lists     []listSpec
	// reason says why the shelf is there, given which of its lists answered.
	reason func(answered []bool) string
}

type shelfJSON struct {
	ID     string        `json:"id"`
	Label  string        `json:"label"`
	Reason string        `json:"reason"`
	Items  []summaryJSON `json:"items"`
}

func fixedReason(s string) func([]bool) string { return func([]bool) string { return s } }

// shelfSpecs lists the shelves in the order they are served. library is
// newest first, which is how the seeds of "because" are picked.
func (a *api) shelfSpecs(library []catalog.Entry) []shelfSpec {
	now := a.Now().UTC()
	day := func(back int) string { return now.AddDate(0, 0, -back).Format(time.DateOnly) }
	discover := func(kind, key string, fresh time.Duration, q url.Values) listSpec {
		return listSpec{key: key, fresh: fresh, fetch: func(ctx context.Context) ([]metadata.Summary, error) {
			return a.TMDB.Discover(ctx, kind, q)
		}}
	}

	specs := []shelfSpec{{
		id: "trending", label: "Trending this week", reason: fixedReason("What people are watching this week"),
		lists: []listSpec{{key: "trending", fresh: trendingFresh, fetch: a.TMDB.Trending}},
	}}

	if len(library) > 0 {
		seeds := library[:min(becauseSeeds, len(library))]
		var lists []listSpec
		for _, t := range seeds {
			lists = append(lists, listSpec{key: "recommendations/" + t.ID, fresh: rankedFresh, fetch: func(ctx context.Context) ([]metadata.Summary, error) {
				return a.TMDB.Recommendations(ctx, t.Kind, t.TMDBID)
			}})
		}
		specs = append(specs, shelfSpec{id: "because", label: "More like your library", lists: lists, reason: func(answered []bool) string {
			var names []string
			for i, ok := range answered {
				if ok {
					names = append(names, seeds[i].Title)
				}
			}
			return "Because you have " + joinNames(names)
		}})
	}

	specs = append(specs,
		shelfSpec{
			id: "streaming", label: "Out to stream now", reason: fixedReason("Movies that reached digital release in the last 60 days"),
			lists: []listSpec{discover("movie", "streaming/movie", releaseFresh, url.Values{
				"with_release_type": {digitalRelease}, "region": {releaseRegion}, "include_adult": {"false"},
				"release_date.gte": {day(streamingDays)}, "release_date.lte": {day(0)}, "sort_by": {"popularity.desc"},
			})},
		},
		shelfSpec{
			id: "new_seasons", label: "New seasons out", reason: fixedReason("Series with an episode out in the last month"),
			lists: []listSpec{discover("series", "new_seasons/series", seasonFresh, url.Values{
				"air_date.gte": {day(newSeasonDays)}, "air_date.lte": {day(0)}, "first_air_date.lte": {day(newSeasonAge)},
				"include_adult": {"false"}, "sort_by": {"popularity.desc"},
			})},
		},
		shelfSpec{
			id: "acclaimed", label: "Acclaimed you don't have", reason: fixedReason("Top rated by a great many voters"),
			lists: []listSpec{
				discover("movie", "acclaimed/movie", rankedFresh, url.Values{"sort_by": {"vote_average.desc"}, "vote_count.gte": {"10000"}, "include_adult": {"false"}}),
				discover("series", "acclaimed/series", rankedFresh, url.Values{"sort_by": {"vote_average.desc"}, "vote_count.gte": {"2000"}, "include_adult": {"false"}}),
			},
		},
		shelfSpec{
			id: "hidden_gems", label: "Hidden gems", reason: fixedReason("Well scored, but few people have rated them"),
			lists: []listSpec{
				discover("movie", "hidden_gems/movie", rankedFresh, url.Values{"sort_by": {"vote_average.desc"}, "vote_average.gte": {"7.5"}, "vote_count.gte": {"200"}, "vote_count.lte": {"2000"}, "include_adult": {"false"}}),
				discover("series", "hidden_gems/series", rankedFresh, url.Values{"sort_by": {"vote_average.desc"}, "vote_average.gte": {"7.5"}, "vote_count.gte": {"100"}, "vote_count.lte": {"1000"}, "include_adult": {"false"}}),
			},
		},
	)
	return specs
}

func joinNames(names []string) string {
	if len(names) < 2 {
		return strings.Join(names, "")
	}
	return strings.Join(names[:len(names)-1], ", ") + " and " + names[len(names)-1]
}

func (a *api) explore(w http.ResponseWriter, r *http.Request) {
	library, err := a.Catalog.Entries(r.Context())
	if err != nil {
		a.internal(w, r, err)
		return
	}
	excluded, err := a.Catalog.HiddenTitles(r.Context())
	if err != nil {
		a.internal(w, r, err)
		return
	}
	for _, t := range library {
		excluded[t.ID] = true
	}
	specs := a.shelfSpecs(library)

	type answer struct {
		items []metadata.Summary
		err   error
	}
	answers := make([][]answer, len(specs))
	var wg sync.WaitGroup
	for i, sp := range specs {
		answers[i] = make([]answer, len(sp.lists))
		for j, l := range sp.lists {
			wg.Go(func() {
				items, err := a.cachedList(r, l)
				answers[i][j] = answer{items, err}
			})
		}
	}
	wg.Wait()
	if r.Context().Err() != nil {
		fail(w, http.StatusBadGateway, "request cancelled")
		return
	}

	shelves := make([]shelfJSON, 0, len(specs))
	for i, sp := range specs {
		answered := make([]bool, len(sp.lists))
		var lists [][]metadata.Summary
		for j, an := range answers[i] {
			if an.err != nil {
				a.Log.Warn("an explore list is missing", "shelf", sp.id, "list", sp.lists[j].key, "err", an.err)
				continue
			}
			answered[j] = true
			lists = append(lists, an.items)
		}
		items := interleave(lists, excluded)
		if len(items) == 0 {
			continue
		}
		shelf := shelfJSON{ID: sp.id, Label: sp.label, Reason: sp.reason(answered), Items: make([]summaryJSON, 0, len(items))}
		for _, m := range items {
			shelf.Items = append(shelf.Items, fromTMDB(m, nil))
		}
		shelves = append(shelves, shelf)
	}
	writeJSON(w, http.StatusOK, map[string]any{"shelves": shelves})
}

func interleave(lists [][]metadata.Summary, excluded map[string]bool) []metadata.Summary {
	var out []metadata.Summary
	seen := map[string]bool{}
	for n := 0; len(out) < shelfSize; n++ {
		more := false
		for _, l := range lists {
			if n >= len(l) {
				continue
			}
			more = true
			m := l[n]
			id := catalog.TitleID(m.Kind, m.TMDBID)
			if excluded[id] || seen[id] || m.Title == "" || m.PosterPath == "" || len(out) == shelfSize {
				continue
			}
			seen[id] = true
			out = append(out, m)
		}
		if !more {
			break
		}
	}
	return out
}

func (a *api) cachedList(r *http.Request, l listSpec) ([]metadata.Summary, error) {
	items, err := cached(a, r, l.key, l.fresh, func(ctx context.Context) ([]metadata.Summary, error) {
		items, err := l.fetch(ctx)
		if err != nil {
			return nil, err
		}
		if items == nil {
			items = []metadata.Summary{}
		}
		a.rememberImages(r.Context(), items)
		return items, nil
	})
	return items, err
}

// cached serves what TMDB last answered under key while it is fresh, asks
// again once it is not, and falls back to the old answer when TMDB fails.
// The per-key lock makes two page loads that need the same answer ask TMDB
// once.
func cached[T any](a *api, r *http.Request, key string, fresh time.Duration, fetch func(ctx context.Context) (T, error)) (T, error) {
	defer a.lists.Lock(key)()
	ctx := r.Context()
	var kept T
	body, at, found, err := a.Catalog.CachedList(ctx, key)
	if err != nil {
		return kept, err
	}
	if found && json.Unmarshal(body, &kept) != nil {
		found = false
	}
	if found && a.Now().Sub(at) < fresh {
		return kept, nil
	}
	got, err := fetch(ctx)
	if err != nil {
		if found {
			return kept, nil
		}
		return got, err
	}
	if body, err := json.Marshal(got); err == nil {
		err = a.Catalog.RememberList(ctx, key, body)
		if err != nil {
			a.Log.Warn("could not keep a TMDB list", "list", key, "err", err)
		}
	}
	return got, nil
}

func (a *api) markNotInterested(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if _, _, ok := parseTitleID(id); !ok {
		fail(w, http.StatusNotFound, "no such title")
		return
	}
	switch err := a.Catalog.HideTitle(r.Context(), id); {
	case errors.Is(err, catalog.ErrInLibrary):
		fail(w, http.StatusConflict, "this title is in the library; remove it first")
	case err != nil:
		a.internal(w, r, err)
	default:
		w.WriteHeader(http.StatusNoContent)
	}
}

func (a *api) unmarkNotInterested(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if _, _, ok := parseTitleID(id); !ok {
		fail(w, http.StatusNotFound, "no such title")
		return
	}
	if err := a.Catalog.UnhideTitle(r.Context(), id); err != nil {
		a.internal(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
