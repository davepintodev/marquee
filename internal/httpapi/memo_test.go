package httpapi

import (
	"context"
	"errors"
	"strconv"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"
)

type stepClock struct{ at atomic.Int64 }

func (c *stepClock) now() time.Time       { return time.Unix(0, c.at.Load()) }
func (c *stepClock) pass(d time.Duration) { c.at.Add(int64(d)) }
func newClock() *stepClock                { c := &stepClock{}; c.at.Store(time.Hour.Nanoseconds()); return c }
func constant(v int) func(context.Context) (int, error) {
	return func(context.Context) (int, error) { return v, nil }
}

func TestMemoSharesOneCallAmongCallersAskingAtOnce(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		m := newMemo[int](time.Minute, newClock().now)
		var calls atomic.Int32
		gate := make(chan struct{})
		fetch := func(context.Context) (int, error) {
			calls.Add(1)
			<-gate
			return 7, nil
		}
		var wg sync.WaitGroup
		got := make([]int, 10)
		for i := range got {
			wg.Go(func() { got[i], _ = m.get(context.Background(), "k", fetch) })
		}
		synctest.Wait()
		close(gate)
		wg.Wait()
		if calls.Load() != 1 {
			t.Errorf("fetch ran %d times, want 1", calls.Load())
		}
		for _, v := range got {
			if v != 7 {
				t.Fatalf("answers = %v", got)
			}
		}
	})
}

func TestMemoAsksAgainOnceStaleAndAfterAFailure(t *testing.T) {
	t.Parallel()
	clock := newClock()
	m := newMemo[int](time.Minute, clock.now)
	if _, err := m.get(context.Background(), "k", func(context.Context) (int, error) { return 0, errors.New("down") }); err == nil {
		t.Fatal("the failure is passed on")
	}
	if v, _ := m.get(context.Background(), "k", constant(1)); v != 1 {
		t.Fatalf("after a failure the next call asks again: %d", v)
	}
	if v, _ := m.get(context.Background(), "k", constant(2)); v != 1 {
		t.Errorf("a fresh answer is reused: %d", v)
	}
	clock.pass(time.Minute)
	if v, _ := m.get(context.Background(), "k", constant(3)); v != 3 {
		t.Errorf("a stale answer is asked again: %d", v)
	}
}

func TestMemoCallerLeavingDoesNotFailTheOthers(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		m := newMemo[int](time.Minute, newClock().now)
		gate := make(chan struct{})
		fetch := func(ctx context.Context) (int, error) {
			<-gate
			return 5, ctx.Err()
		}
		ctx, cancel := context.WithCancel(context.Background())
		first := make(chan error, 1)
		go func() { _, err := m.get(ctx, "k", fetch); first <- err }()
		synctest.Wait()
		second := make(chan int, 1)
		go func() { v, _ := m.get(context.Background(), "k", fetch); second <- v }()
		synctest.Wait()
		cancel()
		if err := <-first; !errors.Is(err, context.Canceled) {
			t.Errorf("the caller that left gets %v", err)
		}
		close(gate)
		if v := <-second; v != 5 {
			t.Errorf("the caller still waiting gets %d", v)
		}
	})
}

func TestMemoForgetDropsWhatARunningCallBrings(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		m := newMemo[int](time.Minute, newClock().now)
		gate := make(chan struct{})
		done := make(chan int, 1)
		go func() {
			v, _ := m.get(context.Background(), "k", func(context.Context) (int, error) { <-gate; return 1, nil })
			done <- v
		}()
		synctest.Wait()
		m.forget()
		close(gate)
		if v := <-done; v != 1 {
			t.Fatalf("the waiting caller gets %d", v)
		}
		if v, _ := m.get(context.Background(), "k", constant(2)); v != 2 {
			t.Errorf("an answer begun before forget is kept: %d", v)
		}
	})
}

func TestMemoKeepsAtMostItsLimit(t *testing.T) {
	t.Parallel()
	clock := newClock()
	m := newMemo[int](time.Minute, clock.now)
	for i := range memoLimit * 3 {
		clock.pass(time.Millisecond)
		_, _ = m.get(context.Background(), strconv.Itoa(i), constant(i))
	}
	if n := len(m.entries); n > memoLimit {
		t.Errorf("memo holds %d answers, want at most %d", n, memoLimit)
	}
}
