package app_test

import (
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/davepintodev/marquee/internal/tmdbfake"
)

// exploreTMDB is newTMDB plus a TMDB with something to say for every shelf.
// Dune and Dune: Prophecy are the titles a test adds to the library; the
// others are what the shelves offer.
func exploreTMDB(t *testing.T) *tmdbfake.Fake {
	t.Helper()
	f := newTMDB(t)
	f.Replace(tmdbfake.Title{Kind: "movie", ID: 438631, Name: "Dune", Date: "2021-09-15", Poster: "/dune-p.jpg", Backdrop: "/dune-b.jpg", IMDb: "tt1160419", Recommended: []int{201, 202}})
	f.Replace(tmdbfake.Title{Kind: "series", ID: 1408, Name: "Dune: Prophecy", Date: "2024-11-17", Poster: "/prophecy-p.jpg", Backdrop: "/prophecy-b.jpg", IMDb: "tt10466872", TVDB: 403000,
		Seasons: []tmdbfake.Season{{Number: 1, Episodes: []tmdbfake.Episode{{Number: 1, Name: "One", AirDate: "2026-11-01"}}}}, Recommended: []int{301, 302}})
	movie := func(id int, name string) {
		f.Add(tmdbfake.Title{Kind: "movie", ID: id, Name: name, Date: "2025-05-05", Poster: fmt.Sprintf("/m%d-p.jpg", id), Backdrop: fmt.Sprintf("/m%d-b.jpg", id)})
	}
	series := func(id int, name string) {
		f.Add(tmdbfake.Title{Kind: "series", ID: id, Name: name, Date: "2020-05-05", Poster: fmt.Sprintf("/s%d-p.jpg", id), Backdrop: fmt.Sprintf("/s%d-b.jpg", id)})
	}
	movie(201, "Rec Movie A")
	movie(202, "Rec Movie B")
	movie(203, "Fresh Digital")
	movie(204, "Top Movie")
	movie(205, "Gem Movie")
	series(301, "Rec Series A")
	series(302, "Rec Series B")
	series(303, "Back Again")
	series(304, "Top Series")
	series(305, "Gem Series")
	f.SetTrending(7, 438631, 301)
	day := func(back int) string { return today.AddDate(0, 0, -back).Format(time.DateOnly) }
	f.SetDiscover("movie", "with_release_type=4&region=US&release_date.gte="+day(60)+"&release_date.lte="+day(0), 203, 438631)
	f.SetDiscover("series", "air_date.gte="+day(30)+"&air_date.lte="+day(0)+"&first_air_date.lte="+day(90), 303)
	f.SetDiscover("movie", "vote_count.gte=10000", 204)
	f.SetDiscover("series", "vote_count.gte=2000", 304)
	f.SetDiscover("movie", "vote_count.lte=2000", 205)
	f.SetDiscover("series", "vote_count.lte=1000", 305)
	return f
}

func startExplore(t *testing.T) *realSvc {
	t.Helper()
	s := startReal(t, exploreTMDB(t))
	s.mustCall("POST", "/api/titles", `{"kind":"movie","tmdbId":438631}`, 201)
	s.mustCall("POST", "/api/titles", `{"kind":"series","tmdbId":1408,"monitor":"none"}`, 201)
	return s
}

type shelf struct {
	ID, Label, Reason string
	Items             []string
}

func shelvesOf(v map[string]any) []shelf {
	var out []shelf
	for _, raw := range v["shelves"].([]any) {
		m := raw.(map[string]any)
		sh := shelf{ID: m["id"].(string), Label: m["label"].(string), Reason: m["reason"].(string)}
		for _, it := range m["items"].([]any) {
			item := it.(map[string]any)
			sh.Items = append(sh.Items, item["id"].(string))
			if item["inLibrary"] != false {
				sh.Items = append(sh.Items, "IN-LIBRARY:"+item["id"].(string))
			}
		}
		out = append(out, sh)
	}
	return out
}

func shelfIDs(shelves []shelf) string {
	var ids []string
	for _, s := range shelves {
		ids = append(ids, s.ID)
	}
	return strings.Join(ids, ",")
}

func byID(shelves []shelf, id string) *shelf {
	for i := range shelves {
		if shelves[i].ID == id {
			return &shelves[i]
		}
	}
	return nil
}

func TestExploreServesTheSixShelvesInOrderWithoutLibraryTitles(t *testing.T) {
	parallelService(t)
	s := startExplore(t)
	shelves := shelvesOf(s.mustCall("GET", "/api/explore", "", 200))

	if got := shelfIDs(shelves); got != "trending,because,streaming,new_seasons,acclaimed,hidden_gems" {
		t.Fatalf("shelves: %s", got)
	}
	want := map[string]string{
		"trending":    "movie-7,series-301",
		"because":     "series-301,movie-201,series-302,movie-202",
		"streaming":   "movie-203",
		"new_seasons": "series-303",
		"acclaimed":   "movie-204,series-304",
		"hidden_gems": "movie-205,series-305",
	}
	for _, sh := range shelves {
		if got := strings.Join(sh.Items, ","); got != want[sh.ID] {
			t.Errorf("%s items = %s, want %s", sh.ID, got, want[sh.ID])
		}
		if sh.Label == "" || sh.Reason == "" {
			t.Errorf("%s needs a label and a reason: %+v", sh.ID, sh)
		}
	}
	if got := byID(shelves, "because").Reason; got != "Because you have Dune: Prophecy and Dune" {
		t.Errorf("because reason = %q", got)
	}
	if got := byID(shelves, "trending").Label; got != "Trending this week" {
		t.Errorf("trending label = %q", got)
	}
}

func TestExploreAsksTMDBForNothingWhileItsAnswersAreFresh(t *testing.T) {
	parallelService(t)
	s := startExplore(t)
	first := s.mustCall("GET", "/api/explore", "", 200)

	before := s.tmdb.Hits("/3/")
	s.now.Store(today.Add(5 * time.Hour).UnixNano())
	second := s.mustCall("GET", "/api/explore", "", 200)
	if n := s.tmdb.Hits("/3/") - before; n != 0 {
		t.Errorf("a warm page load made %d TMDB requests", n)
	}
	if fmt.Sprint(first) != fmt.Sprint(second) {
		t.Errorf("the warm answer differs:\n%v\n%v", first, second)
	}
}

func TestExploreKeepsItsAnswersAcrossARestart(t *testing.T) {
	parallelService(t)
	tm := exploreTMDB(t)
	s := startReal(t, tm)
	s.mustCall("POST", "/api/titles", `{"kind":"movie","tmdbId":438631}`, 201)
	s.mustCall("GET", "/api/explore", "", 200)
	before := tm.Hits("/3/")
	s.stop()

	r := startRealWith(t, tm, "", func(env map[string]string) {
		for k, v := range s.env {
			env[k] = v
		}
	})
	r.mustCall("GET", "/api/explore", "", 200)
	if n := tm.Hits("/3/") - before; n != 0 {
		t.Errorf("the restarted service made %d TMDB requests with a warm cache", n)
	}
}

func TestExploreAsksTMDBAgainOnceItsAnswersAreOld(t *testing.T) {
	parallelService(t)
	s := startExplore(t)
	s.mustCall("GET", "/api/explore", "", 200)

	s.tmdb.SetTrending(7)
	before := s.tmdb.Hits("/3/trending")
	s.now.Store(today.Add(25 * time.Hour).UnixNano())
	shelves := shelvesOf(s.mustCall("GET", "/api/explore", "", 200))

	if s.tmdb.Hits("/3/trending") == before {
		t.Error("trending was not asked again after a day")
	}
	if got := strings.Join(byID(shelves, "trending").Items, ","); got != "movie-7" {
		t.Errorf("the fresh answer replaces the old one: %s", got)
	}
	if n := s.tmdb.Hits("/3/discover/movie"); n < 6 {
		t.Errorf("every discover list is asked again after a day: %d discover movie requests", n)
	}
}

func TestExploreOmitsOnlyTheShelfTMDBCannotAnswer(t *testing.T) {
	parallelService(t)
	for name, down := range map[string]int{"failing": 500, "rate limited": 429} {
		t.Run(name, func(t *testing.T) {
			s := startExplore(t)
			s.tmdb.Down("/3/trending", down)
			shelves := shelvesOf(s.mustCall("GET", "/api/explore", "", 200))
			if got := shelfIDs(shelves); got != "because,streaming,new_seasons,acclaimed,hidden_gems" {
				t.Errorf("shelves: %s", got)
			}
			if strings.Contains(s.logs.String(), tmdbfake.Key) {
				t.Error("the key is in the log")
			}
		})
	}
}

func TestExploreServesAnOlderCopyWhenTMDBIsDown(t *testing.T) {
	parallelService(t)
	s := startExplore(t)
	s.mustCall("GET", "/api/explore", "", 200)

	s.tmdb.Down("/3/", 503)
	s.now.Store(today.Add(48 * time.Hour).UnixNano())
	shelves := shelvesOf(s.mustCall("GET", "/api/explore", "", 200))
	if got := shelfIDs(shelves); got != "trending,because,streaming,new_seasons,acclaimed,hidden_gems" {
		t.Errorf("the stale copies are served when TMDB is down: %s", got)
	}
}

func TestExploreOffersNoBecauseShelfToAnEmptyLibrary(t *testing.T) {
	parallelService(t)
	tm := exploreTMDB(t)
	s := startReal(t, tm)
	shelves := shelvesOf(s.mustCall("GET", "/api/explore", "", 200))
	if got := shelfIDs(shelves); got != "trending,streaming,new_seasons,acclaimed,hidden_gems" {
		t.Errorf("shelves: %s", got)
	}
	if got := strings.Join(byID(shelves, "trending").Items, ","); got != "movie-7,movie-438631,series-301" {
		t.Errorf("with nothing in the library every trending title stays: %s", got)
	}
	if n := tm.Hits("/3/movie/") + tm.Hits("/3/tv/"); n != 0 {
		t.Errorf("no seed, so no recommendation request: %d", n)
	}
}

func TestExploreNamesOnlyTheSeedsTMDBAnsweredFor(t *testing.T) {
	parallelService(t)
	s := startExplore(t)
	s.tmdb.Down("/3/tv/1408/recommendations", 500)
	shelves := shelvesOf(s.mustCall("GET", "/api/explore", "", 200))

	because := byID(shelves, "because")
	if because == nil || because.Reason != "Because you have Dune" || strings.Join(because.Items, ",") != "movie-201,movie-202" {
		t.Errorf("a seed TMDB cannot answer for neither names nor feeds the shelf: %+v", because)
	}
}

func TestExploreReadsAtMostFourSeedsNewestFirst(t *testing.T) {
	parallelService(t)
	tm := exploreTMDB(t)
	s := startReal(t, tm)
	for _, id := range []int{201, 202, 203, 204, 205} {
		s.mustCall("POST", "/api/titles", fmt.Sprintf(`{"kind":"movie","tmdbId":%d}`, id), 201)
		s.now.Add(int64(time.Minute))
	}
	s.mustCall("GET", "/api/explore", "", 200)
	for id, want := range map[int]int{201: 0, 202: 1, 203: 1, 204: 1, 205: 1} {
		if got := tm.Hits(fmt.Sprintf("/3/movie/%d/recommendations", id)); got != want {
			t.Errorf("movie %d: %d recommendation requests, want %d", id, got, want)
		}
	}
}
