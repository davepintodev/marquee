package catalog

import (
	"context"
	"database/sql"
	"time"
)

// DailyBudget is how many scheduled searches one movie or episode gets a
// day; the catalog needs it to tell when a title's next search is tomorrow.
const DailyBudget = 4

// Searching records that the scheduler is searching for a movie (season
// and number zero) or an episode, until the returned func is called. It
// lives in memory only: a search does not outlast the process.
func (s *Store) Searching(titleID string, season, number int) (done func()) {
	k := target{titleID, season, number}
	s.runMu.Lock()
	if s.running == nil {
		s.running = map[target]int{}
	}
	s.running[k]++
	s.runMu.Unlock()
	return func() {
		s.runMu.Lock()
		defer s.runMu.Unlock()
		if s.running[k]--; s.running[k] <= 0 {
			delete(s.running, k)
		}
	}
}

// Hold records that the scheduler sets a movie or an episode aside until
// TorBox has a place for its release, so a Search now waiting on it does
// not read as searching. ReleaseHolds ends every hold.
func (s *Store) Hold(titleID string, season, number int) {
	s.runMu.Lock()
	defer s.runMu.Unlock()
	if s.held == nil {
		s.held = map[target]bool{}
	}
	s.held[target{titleID, season, number}] = true
}

func (s *Store) ReleaseHolds() {
	s.runMu.Lock()
	defer s.runMu.Unlock()
	clear(s.held)
}

func (s *Store) isRunning(k target) bool {
	s.runMu.Lock()
	defer s.runMu.Unlock()
	return s.running[k] > 0
}

func (s *Store) isHeld(k target) bool {
	s.runMu.Lock()
	defer s.runMu.Unlock()
	return s.held[k]
}

type pending struct {
	searchNow bool
	nothing   bool
	nextAt    time.Time
}

// A Search now request waits its turn as wanted and due now; only the search
// in flight reads as searching, or a series of hundreds of queued episodes
// would pulse for the half hour the rate limit spreads them over.
func (s *Store) schedules(ctx context.Context, q queryer, where string, args []any, now time.Time) (map[target]pending, error) {
	backoffEnds, err := sourceBackoffEnds(ctx, q)
	if err != nil {
		return nil, err
	}
	spent, err := budgetSpent(ctx, q, where, args, now)
	if err != nil {
		return nil, err
	}
	tomorrow := now.UTC().Truncate(24 * time.Hour).Add(24 * time.Hour)
	rows, err := q.QueryContext(ctx, `SELECT title_id, season, number, attempts, next_at, forced, follow_up FROM schedule
		WHERE title_id IN (SELECT id FROM titles `+where+`)`, args...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := map[target]pending{}
	for rows.Next() {
		var k target
		var attempts, forced, followUp int
		var next sql.NullInt64
		if err := rows.Scan(&k.titleID, &k.season, &k.number, &attempts, &next, &forced, &followUp); err != nil {
			return nil, err
		}
		p := pending{searchNow: forced == 1, nothing: attempts > 0}
		if next.Valid {
			p.nextAt = time.UnixMilli(next.Int64).UTC()
		}
		switch {
		case !p.searchNow:
		case now.Before(backoffEnds):
			p.nextAt = backoffEnds
		case !s.isHeld(k):
			p.nextAt, p.nothing = now, false
		}
		if !p.searchNow && followUp == 0 && spent[k] && p.nextAt.Before(tomorrow) {
			p.nextAt = tomorrow
		}
		out[k] = p
	}
	return out, rows.Err()
}

// budgetSpent lists the movies and episodes that used their whole daily
// search budget today, which the scheduler leaves alone until the next UTC day.
func budgetSpent(ctx context.Context, q queryer, where string, args []any, now time.Time) (map[target]bool, error) {
	rows, err := q.QueryContext(ctx, `SELECT title_id, season, number FROM search_budget
		WHERE day = ? AND used >= ? AND title_id IN (SELECT id FROM titles `+where+`)`,
		append([]any{now.UTC().Format(time.DateOnly), DailyBudget}, args...)...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := map[target]bool{}
	for rows.Next() {
		var k target
		if err := rows.Scan(&k.titleID, &k.season, &k.number); err != nil {
			return nil, err
		}
		out[k] = true
	}
	return out, rows.Err()
}

func sourceBackoffEnds(ctx context.Context, q queryer) (time.Time, error) {
	rows, err := q.QueryContext(ctx, `SELECT until FROM source_backoff WHERE id = 1`)
	if err != nil {
		return time.Time{}, err
	}
	defer func() { _ = rows.Close() }()
	var until int64
	if rows.Next() {
		if err := rows.Scan(&until); err != nil {
			return time.Time{}, err
		}
	}
	return time.UnixMilli(until).UTC(), rows.Err()
}

func waitState(p pending, running bool, now time.Time) (string, time.Time) {
	if running {
		return "searching", time.Time{}
	}
	next := p.nextAt
	if next.Before(now) {
		next = now
	}
	if p.nothing {
		return "not_found", next
	}
	return "wanted", next
}
