package pipeline

import (
	"sync"
	"time"
)

// SpeedWindow is how far back a download's rate looks; a longer window
// smooths a bursty source, a shorter one follows a change sooner.
const SpeedWindow = 5 * time.Second

// meter turns a download's progress ticks into a rate. It keeps the ticks
// of the last SpeedWindow only, so it holds a handful of numbers however
// long the download runs, and it does no work per byte.
type meter struct {
	mu      sync.Mutex
	samples []sample
	total   int64
}

type sample struct {
	at   time.Time
	done int64
}

func (m *meter) add(at time.Time, done, total int64) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.total = total
	if n := len(m.samples); n > 0 && done < m.samples[n-1].done {
		m.samples = m.samples[:0]
	}
	m.samples = append(m.samples, sample{at, done})
	m.trim(at)
}

func (m *meter) trim(now time.Time) {
	keep := 0
	for keep < len(m.samples) && now.Sub(m.samples[keep].at) > SpeedWindow {
		keep++
	}
	m.samples = append(m.samples[:0], m.samples[keep:]...)
}

func (m *meter) rate(now time.Time) int64 {
	m.mu.Lock()
	defer m.mu.Unlock()
	if n := len(m.samples); n == 0 || now.Sub(m.samples[n-1].at) > SpeedWindow {
		return 0
	}
	m.trim(now)
	if len(m.samples) < 2 {
		return 0
	}
	first, last := m.samples[0], m.samples[len(m.samples)-1]
	span := last.at.Sub(first.at)
	if span <= 0 {
		return 0
	}
	return int64(float64(last.done-first.done) / span.Seconds())
}

// bytes is the latest bytes written and the size reported with them.
func (m *meter) bytes() (done, total int64, ok bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if len(m.samples) == 0 {
		return 0, 0, false
	}
	return m.samples[len(m.samples)-1].done, m.total, true
}

// saver decides when a transfer's bytes are written to the database: at
// most every `every`, and at once when the bytes stop moving, which is
// what the stall timer reads. It is used from the progress callback only.
type saver struct {
	every         time.Duration
	at            time.Time
	lastDone      int64
	savedDone     int64
	savedTotal    int64
	seen, written bool
	total         int64
}

func (s *saver) due(now time.Time, done, total int64) bool {
	stood := s.seen && done == s.lastDone
	s.seen, s.lastDone, s.total = true, done, total
	if s.written && (!stood && now.Sub(s.at) < s.every || done == s.savedDone && total == s.savedTotal) {
		return false
	}
	s.at, s.written, s.savedDone, s.savedTotal = now, true, done, total
	return true
}

// unsaved is the latest bytes, when the database does not have them yet.
func (s *saver) unsaved() (done, total int64, ok bool) {
	if !s.seen || (s.written && s.lastDone == s.savedDone && s.total == s.savedTotal) {
		return 0, 0, false
	}
	return s.lastDone, s.total, true
}
