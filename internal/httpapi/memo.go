package httpapi

import (
	"context"
	"sync"
	"time"
)

// memoLimit bounds the answers one memo keeps, so a burst of different
// searches cannot grow the service's memory without end.
const memoLimit = 128

// memo keeps upstream answers in memory for ttl and makes callers that ask
// for the same key at once share one upstream call. Failures are not kept.
type memo[T any] struct {
	ttl time.Duration
	now func() time.Time

	mu      sync.Mutex
	gen     uint64
	entries map[string]*memoEntry[T]
}

type memoEntry[T any] struct {
	done chan struct{}
	val  T
	err  error
	at   time.Time
	gen  uint64
}

func newMemo[T any](ttl time.Duration, now func() time.Time) *memo[T] {
	return &memo[T]{ttl: ttl, now: now, entries: map[string]*memoEntry[T]{}}
}

// get answers from memory while the kept answer for key is fresh, and
// otherwise calls fetch once for every caller waiting on key. fetch runs
// without the caller's cancellation, so one caller leaving does not fail
// the others; its own client bounds how long it takes.
func (m *memo[T]) get(ctx context.Context, key string, fetch func(context.Context) (T, error)) (T, error) {
	m.mu.Lock()
	e, ok := m.entries[key]
	if ok {
		select {
		case <-e.done:
			if e.err != nil || m.now().Sub(e.at) >= m.ttl {
				ok = false
			}
		default:
		}
	}
	if !ok {
		m.trim()
		e = &memoEntry[T]{done: make(chan struct{}), gen: m.gen}
		m.entries[key] = e
		go m.fill(context.WithoutCancel(ctx), key, e, fetch)
	}
	m.mu.Unlock()
	select {
	case <-e.done:
		return e.val, e.err
	case <-ctx.Done():
		var zero T
		return zero, ctx.Err()
	}
}

func (m *memo[T]) fill(ctx context.Context, key string, e *memoEntry[T], fetch func(context.Context) (T, error)) {
	val, err := fetch(ctx)
	m.mu.Lock()
	e.val, e.err, e.at = val, err, m.now()
	if err != nil || e.gen != m.gen {
		if m.entries[key] == e {
			delete(m.entries, key)
		}
	}
	m.mu.Unlock()
	close(e.done)
}

// trim drops expired answers and, past memoLimit, the oldest ones; the
// caller holds mu.
func (m *memo[T]) trim() {
	if len(m.entries) < memoLimit {
		return
	}
	now := m.now()
	var oldest string
	var oldestAt time.Time
	for k, e := range m.entries {
		select {
		case <-e.done:
		default:
			continue
		}
		if now.Sub(e.at) >= m.ttl {
			delete(m.entries, k)
			continue
		}
		if oldest == "" || e.at.Before(oldestAt) {
			oldest, oldestAt = k, e.at
		}
	}
	if len(m.entries) >= memoLimit && oldest != "" {
		delete(m.entries, oldest)
	}
}

// forget drops every kept answer; a call already running finishes for
// those waiting on it but is not kept.
func (m *memo[T]) forget() {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.gen++
	clear(m.entries)
}
