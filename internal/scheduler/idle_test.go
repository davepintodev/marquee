package scheduler_test

import (
	"context"
	"database/sql"
	"errors"
	"path/filepath"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/davepintodev/marquee/internal/aiostreams"
	"github.com/davepintodev/marquee/internal/catalog"
	"github.com/davepintodev/marquee/internal/metadata"
	"github.com/davepintodev/marquee/internal/scheduler"
	_ "modernc.org/sqlite"
)

type countingSource struct{ searches chan time.Time }

func (c countingSource) Search(context.Context, string, string) ([]aiostreams.Stream, error) {
	c.searches <- time.Now()
	return nil, nil
}

type loop struct {
	cat      *catalog.Store
	s        *scheduler.Scheduler
	passes   atomic.Int32
	searches chan time.Time
}

// startLoop runs the scheduler's own loop over a catalog whose clock is the
// real one, with a movie that is wanted and waits `wait` for its next search.
func startLoop(t *testing.T, wait time.Duration) *loop {
	t.Helper()
	ctx := context.Background()
	l := &loop{searches: make(chan time.Time, 8)}
	var err error
	if l.cat, err = catalog.Open(t.TempDir(), nil); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = l.cat.Close() })
	title, _, err := l.cat.Add(ctx, catalog.NewTitle{Kind: "movie", TMDBID: 1, Title: "Dune", IMDbID: "tt1160419"})
	if err != nil {
		t.Fatal(err)
	}
	if err := l.cat.SetSchedule(ctx, catalog.Target{TitleID: title.ID}, catalog.Schedule{Attempts: 1, NextAt: time.Now().Add(wait)}); err != nil {
		t.Fatal(err)
	}
	l.s = scheduler.New(scheduler.Options{
		Catalog: l.cat, Source: countingSource{l.searches},
		Tuning: scheduler.Tuning{Tick: time.Hour, OnPass: func() { l.passes.Add(1) }},
	})
	runCtx, cancel := context.WithCancel(ctx)
	done := make(chan struct{})
	go func() { l.s.Run(runCtx); close(done) }()
	t.Cleanup(func() { cancel(); <-done })
	return l
}

func (l *loop) requirePasses(t *testing.T, n int32) {
	t.Helper()
	synctest.Wait()
	if got := l.passes.Load(); got < n {
		t.Fatalf("only %d passes, want at least %d", got, n)
	}
}

func TestAnIdleSchedulerSleepsInsteadOfPollingAndWakesOnWake(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		l := startLoop(t, time.Hour)
		l.requirePasses(t, 1)
		settled := l.passes.Load()

		time.Sleep(2500 * time.Millisecond)
		synctest.Wait()
		if n := l.passes.Load() - settled; n != 0 {
			t.Fatalf("an idle scheduler made %d passes in 2.5 s", n)
		}
		l.s.Wake()
		l.requirePasses(t, settled+1)
	})
}

func TestTheSchedulerWakesForACatalogChange(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		l := startLoop(t, time.Hour)
		l.requirePasses(t, 1)
		if err := l.cat.RequestSearch(context.Background(), "movie-1", nil); err != nil {
			t.Fatal(err)
		}
		select {
		case <-l.searches:
		case <-time.After(5 * time.Second):
			t.Fatal("a Search now request did not wake the scheduler")
		}
	})
}

func TestTheSchedulerSleepsUntilTheNextSearchIsDue(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		start := time.Now()
		l := startLoop(t, 700*time.Millisecond)
		l.requirePasses(t, 1)

		select {
		case at := <-l.searches:
			if at.Sub(start) < 600*time.Millisecond {
				t.Errorf("searched %v after the start, before it was due", at.Sub(start))
			}
		case <-time.After(5 * time.Second):
			t.Fatal("the scheduler did not wake when the search came due")
		}
		synctest.Wait()
		if n := l.passes.Load(); n > 4 {
			t.Errorf("%d passes to reach one due search", n)
		}
	})
}

type failingTMDB struct {
	asked  atomic.Int32
	cancel context.CancelFunc
}

func (f *failingTMDB) Details(context.Context, string, int) (metadata.Details, error) {
	// A hot loop would prevent the bubble clock from reaching the test's deadline.
	if f.asked.Add(1) > 4 {
		f.cancel()
	}
	return metadata.Details{}, errors.New("TMDB is down")
}

func (f *failingTMDB) Names(context.Context, string, int, string) (metadata.Names, error) {
	return metadata.Names{}, errors.New("TMDB is down")
}

func TestARefreshThatCannotBeRecordedIsNotRetriedInAHotLoop(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		ctx := context.Background()
		dir := t.TempDir()
		cat, err := catalog.Open(dir, nil)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = cat.Close() })
		if _, _, err := cat.Add(ctx, catalog.NewTitle{Kind: "series", TMDBID: 1, Title: "House", TVDBID: 1}); err != nil {
			t.Fatal(err)
		}
		// With the database refusing to move the refresh's due time, nothing a pass does clears it.
		raw, err := sql.Open("sqlite", "file:"+filepath.Join(dir, catalog.FileName))
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = raw.Close() })
		for _, q := range []string{
			`UPDATE series_refresh SET due_at = 0`,
			`CREATE TRIGGER stuck BEFORE UPDATE ON series_refresh BEGIN SELECT RAISE(ABORT, 'read only'); END`,
		} {
			if _, err := raw.ExecContext(ctx, q); err != nil {
				t.Fatal(err)
			}
		}
		runCtx, cancel := context.WithCancel(ctx)
		tmdb := &failingTMDB{cancel: cancel}
		s := scheduler.New(scheduler.Options{Catalog: cat, TMDB: tmdb, Tuning: scheduler.Tuning{Tick: time.Hour}})
		done := make(chan struct{})
		go func() { s.Run(runCtx); close(done) }()
		t.Cleanup(func() { cancel(); <-done })

		time.Sleep(2500 * time.Millisecond)
		synctest.Wait()
		if n := tmdb.asked.Load(); n > 4 {
			t.Errorf("TMDB was asked %d times in 2.5 s for one stuck refresh", n)
		}
	})
}
