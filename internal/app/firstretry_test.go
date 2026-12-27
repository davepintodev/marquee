package app_test

import (
	"slices"
	"testing"
	"time"

	"github.com/davepintodev/marquee/internal/aiostreamsfake"
	"github.com/davepintodev/marquee/internal/scheduler"
)

const firstRetry = scheduler.FirstRetryDelay

func (r *schedRig) usableDune() []byte {
	url := r.cdn.Add("dune.mkv", listedAt(300<<20))
	return results(listed{name: "Dune.2021.1080p.BluRay.mkv", size: 300 << 20, url: url})
}

func (r *schedRig) movie() map[string]any {
	r.t.Helper()
	return r.mustCall("GET", "/api/titles/movie-438631", "", 200)
}

func TestAnEmptyFirstSearchIsRetriedOnceAndQueuesWhatItFinds(t *testing.T) {
	parallelService(t)
	r := newSchedRig(t, false)
	usable := r.usableDune()
	r.addMovie()
	r.step()
	wantBadge(t, "while the quick retry waits", r.movie(), "wanted", "Wanted")
	wantNext(t, "the quick retry", r.movie(), r.clock().Add(firstRetry))
	if got := r.entries("searched"); len(got) != 0 {
		t.Errorf("nothing is reported yet: %v", got)
	}

	r.aio.Answer("movie", duneID, usable)
	r.advance(firstRetry - time.Second)
	r.step()
	r.wantSearches(1, "a second before the retry")
	r.advance(time.Second)
	r.step()
	r.wantSearches(2, "the retry")
	if got := r.downloads(); len(got) != 1 {
		t.Fatalf("queued %v", got)
	}
	r.advance(time.Minute)
	r.step()
	r.wantSearches(2, "nothing more once it is queued")
	if got := r.downloads(); len(got) != 1 {
		t.Errorf("queued once: %v", got)
	}
	if got := r.entries("searched"); len(got) != 0 {
		t.Errorf("no nothing-found entry: %v", got)
	}
}

func TestASecondEmptyAnswerIsAnOrdinaryFirstMiss(t *testing.T) {
	parallelService(t)
	r := newSchedRig(t, false)
	r.addMovie()
	r.step()
	r.advance(firstRetry)
	r.step()
	r.wantSearches(2, "the quick retry")
	got := r.entries("searched")
	if len(got) != 1 || got[0]["message"] != "Searched and found no releases. Searching again in 15 minutes." {
		t.Fatalf("history: %v", r.history())
	}
	wantBadge(t, "after both came back empty", r.movie(), "not_found", "Not found")
	wantNext(t, "normal backoff", r.movie(), r.clock().Add(15*time.Minute))
	r.advance(15*time.Minute - time.Second)
	r.step()
	r.wantSearches(2, "no more rapid retries")
	r.advance(time.Second)
	r.step()
	r.wantSearches(3, "the 15 minute search")
	r.advance(firstRetry)
	r.step()
	r.wantSearches(3, "a later empty answer has no quick retry")
}

func TestAFilteredFirstAnswerIsNotRetriedQuickly(t *testing.T) {
	parallelService(t)
	r := newSchedRig(t, false)
	r.aio.Answer("movie", duneID, results(listed{name: "Dune.2021.sample.mkv", size: 30 << 20, url: "http://x.invalid/a"}))
	r.addMovie()
	r.step()
	wantNext(t, "normal backoff", r.movie(), r.clock().Add(15*time.Minute))
	r.advance(firstRetry)
	r.step()
	r.wantSearches(1, "releases were listed")
}

func TestASearchNowThatIsFirstAndEmptyIsNotRetriedQuickly(t *testing.T) {
	parallelService(t)
	r := newSchedRig(t, false)
	r.addMovie()
	r.mustCall("POST", "/api/titles/movie-438631/search", "", 200)
	r.step()
	wantNext(t, "normal backoff", r.movie(), r.clock().Add(15*time.Minute))
	r.advance(firstRetry)
	r.step()
	r.wantSearches(1, "the owner's search is reported as it is")
}

func TestAManualReleaseLookupLeavesTheQuickRetryAlone(t *testing.T) {
	parallelService(t)
	r := newSchedRig(t, false)
	r.addMovie()
	r.mustCall("GET", "/api/titles/movie-438631/releases", "", 200)
	r.step()
	wantNext(t, "the first automatic search still gets its retry", r.movie(), r.clock().Add(firstRetry))
}

func TestTheQuickRetryWaitsOutASourceFailureAndHappensOnlyOnce(t *testing.T) {
	parallelService(t)
	r := newSchedRig(t, false)
	r.addMovie()
	r.step()
	r.aio.Fail(aiostreamsfake.Step{Status: 500})
	r.advance(firstRetry)
	r.step()
	r.wantSearches(2, "the retry, which fails")
	r.aio.Heal()
	r.advance(time.Minute - time.Second)
	r.step()
	r.wantSearches(2, "the source backoff holds it")
	r.advance(time.Second)
	r.step()
	r.wantSearches(3, "tried once the source backoff ends")
	wantNext(t, "then normal backoff", r.movie(), r.clock().Add(15*time.Minute))
}

func TestAPendingQuickRetryStartsNothingForAnUnmonitoredTitle(t *testing.T) {
	parallelService(t)
	r := newSchedRig(t, false)
	usable := r.usableDune()
	r.addMovie()
	r.step()
	r.aio.Answer("movie", duneID, usable)
	r.mustCall("PATCH", "/api/titles/movie-438631", `{"monitored":false}`, 200)
	r.advance(firstRetry)
	r.step()
	r.wantSearches(1, "an unmonitored title is not searched")
	if got := r.downloads(); len(got) != 0 {
		t.Errorf("queued %v", got)
	}
}

func TestAPendingQuickRetrySurvivesARestartWithoutStartingEarly(t *testing.T) {
	parallelService(t)
	r := newSchedRig(t, false)
	usable := r.usableDune()
	r.addMovie()
	r.step()
	r.aio.Answer("movie", duneID, usable)
	r.stop()
	r.start()
	r.step()
	r.wantSearches(1, "not before its time")
	r.advance(firstRetry)
	r.step()
	r.wantSearches(2, "the retry")
	if got := r.downloads(); len(got) != 1 {
		t.Errorf("queued %v", got)
	}
}

func TestADueQuickRetryGoesBeforeFirstSearchesWhichStillGetTheirTurn(t *testing.T) {
	parallelService(t)
	r := newSchedRig(t, false)
	r.mustCall("POST", "/api/titles", seriesBody, 201)
	r.addMovie()
	for range 4 {
		r.step()
		r.advance(firstRetry)
	}
	var got []string
	for _, s := range r.aio.Searches() {
		got = append(got, s.ID)
	}
	want := []string{duneID, duneID, "tvdb:403000:1:1", "tvdb:403000:1:1"}
	if !slices.Equal(got, want) {
		t.Errorf("searches %v, want %v", got, want)
	}
}

func TestTheQuickRetryDelayStartsWhenTheEmptyAnswerArrives(t *testing.T) {
	parallelService(t)
	r := newSchedRig(t, false)
	r.addMovie()
	r.aio.Before(func(aiostreamsfake.Search) { r.advance(firstRetry + 20*time.Second) })
	r.step()
	r.aio.Before(nil)
	wantNext(t, "the quick retry", r.movie(), r.clock().Add(firstRetry))
	r.advance(firstRetry - time.Second)
	r.step()
	r.wantSearches(1, "a second before the full delay after the answer")
	r.advance(time.Second)
	r.step()
	r.wantSearches(2, "the full delay after the answer")
}
