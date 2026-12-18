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

const explorePruneSQL = `DELETE FROM explore_cache WHERE fetched_ms < ?`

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
	if _, err := tx.ExecContext(ctx, explorePruneSQL, now.Add(-exploreKeep).UnixMilli()); err != nil {
		return err
	}
	return tx.Commit()
}

// ErrInLibrary is answered when a title in the library is marked not interested.
var ErrInLibrary = errors.New("catalog: the title is in the library")

// HideTitle marks a title not interested; marking it again changes nothing.
// A title in the library answers ErrInLibrary: the check and the insert are
// one statement, so a title added meanwhile is never marked.
func (s *Store) HideTitle(ctx context.Context, id string) error {
	res, err := s.w.ExecContext(ctx, `INSERT INTO not_interested (title_id, at_ms)
		SELECT ?, ? WHERE NOT EXISTS (SELECT 1 FROM titles WHERE id = ?)
		ON CONFLICT(title_id) DO NOTHING`, id, s.now().UnixMilli(), id)
	if err != nil {
		return err
	}
	if n, err := res.RowsAffected(); err == nil && n == 0 {
		var inLibrary bool
		if err := s.w.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM titles WHERE id = ?)`, id).Scan(&inLibrary); err != nil {
			return err
		}
		if inLibrary {
			return ErrInLibrary
		}
	}
	return nil
}

// UnhideTitle forgets the mark; a title that has none is left as it is.
func (s *Store) UnhideTitle(ctx context.Context, id string) error {
	_, err := s.w.ExecContext(ctx, `DELETE FROM not_interested WHERE title_id = ?`, id)
	return err
}

// HiddenTitles returns the ids of the titles marked not interested.
func (s *Store) HiddenTitles(ctx context.Context) (map[string]bool, error) {
	rows, err := s.r.QueryContext(ctx, `SELECT title_id FROM not_interested`)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := map[string]bool{}
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		out[id] = true
	}
	return out, rows.Err()
}

// forgetNotInterested is called by every transaction that inserts a title, so a title that joins the library is not left hidden for when it leaves.
func forgetNotInterested(ctx context.Context, tx *sql.Tx, id string) error {
	_, err := tx.ExecContext(ctx, `DELETE FROM not_interested WHERE title_id = ?`, id)
	return err
}
