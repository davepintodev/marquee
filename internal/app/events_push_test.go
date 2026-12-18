package app_test

import (
	"testing"
	"time"

	"github.com/davepintodev/marquee/internal/debridfake"
)

const pushWithin = 50 * time.Millisecond

// arrives waits for an event, then checks it was on the stream no later
// than pushWithin after the call that caused it answered.
func (s *stream) arrives(what string, answered time.Time, ok func(sseEvent) bool) sseEvent {
	s.t.Helper()
	e := s.next(what, ok)
	if late := e.at.Sub(answered); late > pushWithin {
		s.t.Errorf("%s reached the stream %v after the call answered, want within %v", what, late, pushWithin)
	}
	return e
}

func TestTheStreamPushesAPauseResumeCancelAndTitleChangeAtOnce(t *testing.T) {
	r, _ := setup(t)
	r.noStall()
	s := r.openStream()
	url := r.cdn.Add("big.mkv", debridfake.File{Data: debridfake.MKV(3 << 20), HoldAt: 1 << 20})
	d := r.enqueue(movieJob(url, "big.mkv"))
	r.waitPercent(d.ID, 15)

	progress := func(state string) func(sseEvent) bool {
		return func(e sseEvent) bool {
			return e.name == "progress" && e.data["downloadId"] == d.ID && e.data["state"] == state
		}
	}

	r.mustCall("POST", "/api/downloads/"+d.ID+"/pause", "", 200)
	s.arrives("the pause", time.Now(), progress("paused"))

	r.mustCall("POST", "/api/downloads/"+d.ID+"/resume", "", 200)
	s.arrives("the resume", time.Now(), func(e sseEvent) bool {
		return e.name == "progress" && e.data["downloadId"] == d.ID && e.data["state"] != "paused"
	})
	r.waitPercent(d.ID, 15)

	r.mustCall("POST", "/api/downloads/"+d.ID+"/cancel", "", 204)
	s.arrives("the cancel", time.Now(), func(e sseEvent) bool {
		return e.name == "title" && e.data["titleId"] == "movie-438631" && e.data["badge"].(map[string]any)["state"] != "downloading"
	})

	r.mustCall("POST", "/api/titles", `{"kind":"movie","tmdbId":7}`, 201)
	s.arrives("the added title", time.Now(), isTitle("movie-7", "wanted"))
	r.mustCall("PATCH", "/api/titles/movie-7", `{"monitored":false}`, 200)
	s.arrives("the unmonitored title", time.Now(), isTitle("movie-7", "missing"))
	r.mustCall("DELETE", "/api/titles/movie-7", "", 204)
	s.arrives("the removed title", time.Now(), isTitle("movie-7", ""))
}

func TestAnOpenStreamWithNothingGoingOnReadsNothing(t *testing.T) {
	r, _ := setup(t)
	s := r.openStream()
	r.mustCall("POST", "/api/titles", `{"kind":"movie","tmdbId":7}`, 201)
	s.next("the added title", isTitle("movie-7", "wanted"))
	time.Sleep(200 * time.Millisecond)

	reads := r.store.Load().FullReads()
	time.Sleep(2500 * time.Millisecond)
	if n := r.store.Load().FullReads() - reads; n != 0 {
		t.Errorf("an idle stream loaded the whole library %d times in 2.5 s", n)
	}
}

func TestADownloadsLiveBytesReachTheStreamAndTheListWhileTheDatabaseTrailsThem(t *testing.T) {
	r, _ := setup(t)
	r.stop()
	// Reports come slower than the bytes arrive and the save interval is out
	// of reach, so the only write a moving transfer makes is its first.
	r.stallTimeout, r.progressEvery, r.saveEvery = time.Minute, 200*time.Millisecond, time.Hour
	r.startService()
	s := r.openStream()
	url := r.cdn.Add("big.mkv", debridfake.File{Data: debridfake.MKV(64 << 20), Pace: 5 * time.Millisecond})
	d := r.enqueue(movieJob(url, "big.mkv"))

	s.next("progress past half way", func(e sseEvent) bool {
		return e.name == "progress" && e.data["downloadId"] == d.ID && e.data["percent"].(float64) >= 60
	})
	if got := r.download(d.ID); got["percent"].(float64) < 60 {
		t.Errorf("the list shows %v%% while the stream showed 60%%", got["percent"])
	}
	stored, err := r.store.Load().GetDownload(t.Context(), d.ID)
	if err != nil {
		t.Fatal(err)
	}
	if stored.BytesDone >= stored.BytesTotal*6/10 {
		t.Errorf("the database holds %d of %d bytes while the stream showed 60%%: progress is saved on every report", stored.BytesDone, stored.BytesTotal)
	}
}

func TestABurstOfWritesCostsTheStreamAFewLooksNotOneEach(t *testing.T) {
	r, _ := setup(t)
	s := r.openStream()
	r.mustCall("POST", "/api/titles", `{"kind":"movie","tmdbId":7}`, 201)
	s.next("the added title", isTitle("movie-7", "wanted"))
	time.Sleep(200 * time.Millisecond)

	store := r.store.Load()
	before := store.FullReads()
	began := time.Now()
	for i := range 300 {
		if err := store.SetSourceBackoff(t.Context(), i, time.Time{}); err != nil {
			t.Fatal(err)
		}
	}
	time.Sleep(300 * time.Millisecond)
	// The stream looks again once per 20 ms settle, so a slow machine (the race
	// detector) that spreads the burst out earns a few more looks.
	if n, most := store.FullReads()-before, 3+int64(time.Since(began)/(20*time.Millisecond)); n > most {
		t.Errorf("300 writes in a burst made the stream load the whole library %d times, want at most %d", n, most)
	}
}
