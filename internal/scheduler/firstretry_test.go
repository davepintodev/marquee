package scheduler_test

import (
	"testing"
	"testing/synctest"
	"time"

	"github.com/davepintodev/marquee/internal/scheduler"
)

func TestTheLoopWakesForTheQuickRetryOnce(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		l := startLoop(t, neverSearched)
		first, second := <-l.searches, <-l.searches
		if got := second.Sub(first); got != scheduler.FirstRetryDelay {
			t.Errorf("retried after %v", got)
		}
		time.Sleep(time.Minute)
		synctest.Wait()
		if n := len(l.searches); n != 0 {
			t.Errorf("%d more searches after the retry", n)
		}
	})
}

func TestStoppingTheLoopDropsAPendingQuickRetry(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		l := startLoop(t, neverSearched)
		<-l.searches
		synctest.Wait()
		l.stop()
		time.Sleep(2 * scheduler.FirstRetryDelay)
		synctest.Wait()
		if n := len(l.searches); n != 0 {
			t.Errorf("%d searches after the stop", n)
		}
	})
}
