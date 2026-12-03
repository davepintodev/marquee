package catalog

import (
	"context"
	"database/sql"
	"errors"
	"time"
)

// exploreKeep is how long an unused list of titles from TMDB is kept: an old
// one still beats an empty shelf while TMDB is down, but not for ever.
const exploreKeep = 30 * 24 * time.Hour

// CachedList returns the last list stored under key and when it was stored.
func (s *Store) CachedList(ctx context.Context, key string) (body []byte, at time.Time, found bool, err error) {
	var ms int64
	err = s.r.QueryRowContext(ctx, `SELECT body, fetched_ms FROM explore_cache WHERE key = ?`, key).Scan(&body, &ms)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, time.Time{}, false, nil
	}
	if err != nil {
		return nil, time.Time{}, false, err
	}
	return body, time.UnixMilli(ms).UTC(), true, nil
}

// RememberList stores a list under key, stamped with the store's clock, and
// forgets lists too old to be worth serving.
func (s *Store) RememberList(ctx context.Context, key string, body []byte) error {
	now := s.now()
	tx, err := s.w.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	if _, err := tx.ExecContext(ctx, `INSERT INTO explore_cache (key, fetched_ms, body) VALUES (?, ?, ?)
		ON CONFLICT(key) DO UPDATE SET fetched_ms = excluded.fetched_ms, body = excluded.body`, key, now.UnixMilli(), string(body)); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM explore_cache WHERE fetched_ms < ?`, now.Add(-exploreKeep).UnixMilli()); err != nil {
		return err
	}
	return tx.Commit()
}
