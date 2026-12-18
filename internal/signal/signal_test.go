package signal_test

import (
	"testing"

	"github.com/davepintodev/marquee/internal/signal"
)

func TestFireCoalescesAndStopsAfterUnsubscribe(t *testing.T) {
	t.Parallel()
	var b signal.Bus
	b.Fire()
	ch, stop := b.Subscribe()
	other, stopOther := b.Subscribe()
	defer stopOther()
	select {
	case <-ch:
		t.Fatal("a signal fired before subscribing was delivered")
	default:
	}
	b.Fire()
	b.Fire()
	b.Fire()
	<-ch
	select {
	case <-ch:
		t.Fatal("three fires were not coalesced into one signal")
	default:
	}
	<-other
	stop()
	b.Fire()
	select {
	case <-ch:
		t.Fatal("a signal reached an ended subscription")
	default:
	}
	<-other
}
