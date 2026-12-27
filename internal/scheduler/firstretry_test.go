package scheduler_test

import (
	"context"
	"testing"
	"testing/synctest"
	"time"

	"github.com/davepintodev/marquee/internal/catalog"
	"github.com/davepintodev/marquee/internal/scheduler"
)

func TestTheLoopWakesForTheQuickRetryAndStoppingItDropsNothingEarly(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		ctx := context.Background()
		cat, err := catalog.Open(t.TempDir(), nil)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = cat.Close() })
		if _, _, err := cat.Add(ctx, catalog.NewTitle{Kind: "movie", TMDBID: 1, Title: "Dune", IMDbID: "tt1160419"}); err != nil {
			t.Fatal(err)
		}
		searches := make(chan time.Time, 8)
		s := scheduler.New(scheduler.Options{Catalog: cat, Source: countingSource{searches}, Tuning: scheduler.Tuning{Tick: time.Hour}})
		runCtx, cancel := context.WithCancel(ctx)
		done := make(chan struct{})
		go func() { s.Run(runCtx); close(done) }()

		first, second := <-searches, <-searches
		if got := second.Sub(first); got != scheduler.FirstRetryDelay {
			t.Errorf("retried after %v", got)
		}
		time.Sleep(time.Minute)
		synctest.Wait()
		if n := len(searches); n != 0 {
			t.Errorf("%d more searches after the retry", n)
		}
		cancel()
		<-done
	})
}
