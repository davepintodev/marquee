package app_test

import (
	"strings"
	"testing"
	"time"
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
	s := startExplore(t)
	s.tmdb.SetDiscoverPages("movie", "with_genres=35&primary_release_date.gte=2020-01-01&primary_release_date.lte=2029-12-31"+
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

func TestDiscoverOutToStreamAsksForAPastDigitalReleaseOfMoviesOnly(t *testing.T) {
	s := startExplore(t)
	s.tmdb.SetDiscover("movie", "with_release_type=4&region=US&release_date.lte="+today.Format(time.DateOnly), 203)
	s.tmdb.SetDiscover("movie", "sort_by=popularity.desc", 204)
	s.tmdb.SetDiscover("series", "sort_by=popularity.desc", 303)

	if got := resultIDs(s.mustCall("GET", "/api/discover?streaming=true", "", 200)); got != "movie-203" {
		t.Errorf("streaming movies = %s", got)
	}
	if got := resultIDs(s.mustCall("GET", "/api/discover?kind=series&streaming=true", "", 200)); got != "series-303" {
		t.Errorf("series ignore streaming: %s", got)
	}
}

func TestDiscoverRefusesFiltersItCannotAsk(t *testing.T) {
	s := startExplore(t)
	for _, q := range []string{"kind=series&genre=horror", "genre=noir", "decade=1995", "maxRuntime=0", "minScore=11", "language=eng", "streaming=maybe", "page=501", "kind=person"} {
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
	s := startExplore(t)
	s.tmdb.Down("/3/discover", 500)
	s.mustCall("GET", "/api/discover?genre=western", "", 502)
}
