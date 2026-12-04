package app_test

import (
	"strings"
	"testing"
)

func exploreItems(s *realSvc) map[string]string {
	out := map[string]string{}
	for _, sh := range shelvesOf(s.mustCall("GET", "/api/explore", "", 200)) {
		out[sh.ID] = strings.Join(sh.Items, ",")
	}
	return out
}

func TestNotInterestedHidesATitleFromEveryShelfAndUndoBringsItBack(t *testing.T) {
	s := startExplore(t)
	before := exploreItems(s)
	if !strings.Contains(before["trending"], "series-301") || !strings.Contains(before["because"], "series-301") {
		t.Fatalf("the title is meant to be on two shelves: %v", before)
	}

	s.mustCall("PUT", "/api/titles/series-301/not-interested", "", 204)
	after := exploreItems(s)
	for id, items := range after {
		if strings.Contains(items, "series-301") {
			t.Errorf("shelf %s still has the hidden title: %s", id, items)
		}
	}
	if after["trending"] != "movie-7" || after["acclaimed"] != before["acclaimed"] {
		t.Errorf("only the hidden title goes: %v", after)
	}

	s.mustCall("DELETE", "/api/titles/series-301/not-interested", "", 204)
	if got := exploreItems(s); got["trending"] != before["trending"] || got["because"] != before["because"] {
		t.Errorf("undo restores the shelves: %v", got)
	}
}

func TestNotInterestedIsIdempotentBothWays(t *testing.T) {
	s := startExplore(t)
	s.mustCall("PUT", "/api/titles/movie-7/not-interested", "", 204)
	s.mustCall("PUT", "/api/titles/movie-7/not-interested", "", 204)
	s.mustCall("DELETE", "/api/titles/movie-7/not-interested", "", 204)
	s.mustCall("DELETE", "/api/titles/movie-7/not-interested", "", 204)
}

func TestTheAboutOfATitleSaysWhetherItIsNotInterested(t *testing.T) {
	s := startExplore(t)
	if got := s.mustCall("GET", "/api/titles/movie-7/about", "", 200)["notInterested"]; got != false {
		t.Errorf("before: %v", got)
	}
	s.mustCall("PUT", "/api/titles/movie-7/not-interested", "", 204)
	if got := s.mustCall("GET", "/api/titles/movie-7/about", "", 200)["notInterested"]; got != true {
		t.Errorf("after: %v", got)
	}
	s.mustCall("DELETE", "/api/titles/movie-7/not-interested", "", 204)
	if got := s.mustCall("GET", "/api/titles/movie-7/about", "", 200)["notInterested"]; got != false {
		t.Errorf("after undo: %v", got)
	}
}

func TestANotInterestedTitleStaysHiddenAcrossARestart(t *testing.T) {
	tm := exploreTMDB(t)
	s := startReal(t, tm)
	s.mustCall("PUT", "/api/titles/series-301/not-interested", "", 204)
	s.stop()

	r := startRealWith(t, tm, "", func(env map[string]string) {
		for k, v := range s.env {
			env[k] = v
		}
	})
	if got := exploreItems(r)["trending"]; strings.Contains(got, "series-301") {
		t.Errorf("hidden again after a restart: %s", got)
	}
	if got := r.mustCall("GET", "/api/titles/series-301/about", "", 200)["notInterested"]; got != true {
		t.Errorf("about after restart: %v", got)
	}
}

func TestATitleInTheLibraryCannotBeMarkedNotInterested(t *testing.T) {
	s := startExplore(t)
	if r := s.call("PUT", "/api/titles/movie-438631/not-interested", ""); r.status != 409 {
		t.Errorf("library title: %d %s", r.status, r.body)
	}
	if r := s.bad("PUT", "/api/titles/nonsense/not-interested", ""); r.status != 404 {
		t.Errorf("bad id: %d %s", r.status, r.body)
	}
	if r := s.bad("DELETE", "/api/titles/nonsense/not-interested", ""); r.status != 404 {
		t.Errorf("bad id on undo: %d %s", r.status, r.body)
	}
}

func TestAddingAHiddenTitleForgetsThatItWasHidden(t *testing.T) {
	s := startExplore(t)
	s.mustCall("PUT", "/api/titles/movie-7/not-interested", "", 204)
	s.mustCall("POST", "/api/titles", `{"kind":"movie","tmdbId":7}`, 201)
	s.mustCall("DELETE", "/api/titles/movie-7", "", 204)
	if got := exploreItems(s)["trending"]; !strings.Contains(got, "movie-7") {
		t.Errorf("a title added and removed again is offered as before: %s", got)
	}
}
