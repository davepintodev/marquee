package app_test

import (
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/davepintodev/marquee/internal/tmdbfake"
)

func resultIDs(v map[string]any) string {
	var ids []string
	for _, raw := range v["results"].([]any) {
		m := raw.(map[string]any)
		ids = append(ids, m["id"].(string))
		if m["inLibrary"] != false {
			ids = append(ids, "IN-LIBRARY:"+m["id"].(string))
		}
	}
	return strings.Join(ids, ",")
}

func TestDiscoverAsksTMDBWithTheFiltersAndLeavesOutLibraryAndHiddenTitles(t *testing.T) {
	parallelService(t)
	s := startExplore(t)
	s.tmdb.SetDiscoverPages("movie", "with_genres=35&primary_release_date.gte=2020-01-01&primary_release_date.lte="+today.Format(time.DateOnly)+
		"&with_runtime.gte=1&with_runtime.lte=120&vote_average.gte=7.5&vote_count.gte=100&with_original_language=en"+
		"&sort_by=popularity.desc&include_adult=false&page=1", 3, 201, 438631, 202, 203)
	s.mustCall("PUT", "/api/titles/movie-202/not-interested", "", 204)

	v := s.mustCall("GET", "/api/discover?kind=movie&genre=comedy&decade=2020&maxRuntime=120&minScore=7.5&language=en", "", 200)
	if got := resultIDs(v); got != "movie-201,movie-203" {
		t.Errorf("results = %s, want the two not in the library nor hidden", got)
	}
	if v["page"] != 1.0 || v["totalPages"] != 3.0 {
		t.Errorf("page %v of %v, want 1 of 3", v["page"], v["totalPages"])
	}
}

func TestDiscoverServesTheAskedPage(t *testing.T) {
	parallelService(t)
	s := startExplore(t)
	s.tmdb.SetDiscoverPages("series", "with_genres=10765&page=2", 2, 304, 305)
	v := s.mustCall("GET", "/api/discover?kind=series&genre=science_fiction&page=2", "", 200)
	if got := resultIDs(v); got != "series-304,series-305" {
		t.Errorf("results = %s", got)
	}
	if v["page"] != 2.0 || v["totalPages"] != 2.0 {
		t.Errorf("page %v of %v, want 2 of 2", v["page"], v["totalPages"])
	}
}

func TestDiscoverSplitsMoviesIntoOutToStreamAndUpcomingWithNoGap(t *testing.T) {
	parallelService(t)
	tmdb := exploreTMDB(t)
	day := func(d int) string { return today.AddDate(0, 0, d).Format(time.DateOnly) }
	movie := func(id int, date string, theatrical, digital []string) {
		tmdb.Add(tmdbfake.Title{Kind: "movie", ID: id, Name: fmt.Sprint("M", id), Date: date, Poster: "/p.jpg", Theatrical: theatrical, Digital: digital})
	}
	movie(601, "2010-06-01", nil, nil)                           // long out, no digital date on TMDB
	movie(602, day(-90), []string{day(-90)}, []string{day(-20)}) // in cinemas, then out on digital
	movie(603, day(-14), []string{day(-14)}, nil)                // in cinemas now
	movie(604, day(-30), []string{day(-30)}, []string{day(15)})  // in cinemas, digital date ahead
	movie(605, day(40), []string{day(40)}, nil)                  // still to come
	cutoff := today.AddDate(-1, 0, 0).Format(time.DateOnly)
	tmdb.SetDiscover("movie", "primary_release_date.lte="+day(0), 601, 602, 603, 604)
	tmdb.SetDiscover("movie", "primary_release_date.gte="+cutoff, 602, 603, 604, 605)
	s := startReal(t, tmdb)

	if got := resultIDs(s.mustCall("GET", "/api/discover", "", 200)); got != "movie-601,movie-602" {
		t.Errorf("out to stream = %s", got)
	}
	if got := resultIDs(s.mustCall("GET", "/api/discover?release=upcoming", "", 200)); got != "movie-603,movie-604,movie-605" {
		t.Errorf("upcoming = %s", got)
	}
	if n := tmdb.Hits("/3/movie/601/release_dates"); n != 0 {
		t.Errorf("a movie out for over a year had its releases asked %d times", n)
	}
	if n := tmdb.Hits("/3/movie/603/release_dates"); n != 1 {
		t.Errorf("a movie's releases were asked %d times for two lists, want 1", n)
	}
}

func TestDiscoverSplitsSeriesByTheirFirstEpisode(t *testing.T) {
	parallelService(t)
	s := startExplore(t)
	now, next := today.Format(time.DateOnly), today.AddDate(0, 0, 1).Format(time.DateOnly)
	s.tmdb.SetDiscover("series", "first_air_date.gte="+next, 304)
	s.tmdb.SetDiscover("series", "first_air_date.lte="+now, 303)

	for q, want := range map[string]string{
		"kind=series":                  "series-303",
		"kind=series&release=out":      "series-303",
		"kind=series&release=upcoming": "series-304",
	} {
		if got := resultIDs(s.mustCall("GET", "/api/discover?"+q, "", 200)); got != want {
			t.Errorf("%q: %s, want %s", q, got, want)
		}
	}
}

func TestDiscoverKeepsADecadeInsideTheReleaseWindow(t *testing.T) {
	parallelService(t)
	s := startExplore(t)
	now := today.Format(time.DateOnly)
	s.tmdb.SetDiscover("series", "first_air_date.gte=2020-01-01&first_air_date.lte="+now, 305)
	if got := resultIDs(s.mustCall("GET", "/api/discover?kind=series&decade=2020", "", 200)); got != "series-305" {
		t.Errorf("series out in the 2020s = %s", got)
	}

	before := s.tmdb.Hits("/3/discover")
	v := s.mustCall("GET", "/api/discover?kind=series&decade=1990&release=upcoming", "", 200)
	if got := resultIDs(v); got != "" || v["totalPages"] != 0.0 {
		t.Errorf("upcoming in the 1990s = %q of %v pages, want nothing", got, v["totalPages"])
	}
	if n := s.tmdb.Hits("/3/discover") - before; n != 0 {
		t.Errorf("an empty window asked TMDB %d times", n)
	}
}

func TestDiscoverRefusesFiltersItCannotAsk(t *testing.T) {
	parallelService(t)
	s := startExplore(t)
	for _, q := range []string{"kind=series&genre=horror", "genre=noir", "decade=1995", "maxRuntime=0", "minScore=11", "language=eng", "release=soon", "page=501", "kind=person"} {
		if r := s.bad("GET", "/api/discover?"+q, ""); r.status != 400 {
			t.Errorf("%s: %d, want 400: %s", q, r.status, r.body)
		}
	}
	// The contract declares 400 for a filter it allows but the kind lacks.
	if r := s.call("GET", "/api/discover?kind=series&genre=horror", ""); r.status != 400 {
		t.Errorf("series horror: %d", r.status)
	}
}

func TestDiscoverAsksTMDBForNothingWhileAPageIsFresh(t *testing.T) {
	parallelService(t)
	s := startExplore(t)
	s.tmdb.SetDiscover("movie", "with_genres=35", 201)
	s.mustCall("GET", "/api/discover?genre=comedy", "", 200)

	before := s.tmdb.Hits("/3/discover")
	s.now.Store(today.Add(5 * time.Hour).UnixNano())
	if got := resultIDs(s.mustCall("GET", "/api/discover?genre=comedy", "", 200)); got != "movie-201" {
		t.Errorf("warm results = %s", got)
	}
	if n := s.tmdb.Hits("/3/discover") - before; n != 0 {
		t.Errorf("a warm page made %d TMDB requests", n)
	}

	s.now.Store(today.Add(7 * time.Hour).UnixNano())
	s.tmdb.Down("/3/discover", 503)
	if got := resultIDs(s.mustCall("GET", "/api/discover?genre=comedy", "", 200)); got != "movie-201" {
		t.Errorf("an old copy is served while TMDB is down: %s", got)
	}
}

func TestDiscoverWithoutTMDBOrACopyIsAnError(t *testing.T) {
	parallelService(t)
	s := startExplore(t)
	s.tmdb.Down("/3/discover", 500)
	s.mustCall("GET", "/api/discover?genre=western", "", 502)
}
