package catalog

import (
	"context"
	"fmt"
)

// Settings returns every saved setting by key. A saved empty value is
// kept: it is how an optional setting is turned off over a file's value.
func (s *Store) Settings(ctx context.Context) (map[string]string, error) {
	rows, err := s.w.QueryContext(ctx, `SELECT key, value FROM settings`)
	if err != nil {
		return nil, fmt.Errorf("catalog: %w", err)
	}
	defer func() { _ = rows.Close() }()
	out := map[string]string{}
	for rows.Next() {
		var k, v string
		if err := rows.Scan(&k, &v); err != nil {
			return nil, fmt.Errorf("catalog: %w", err)
		}
		out[k] = v
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("catalog: %w", err)
	}
	return out, nil
}

// SaveSettings stores the values in set and deletes the keys in drop in
// one transaction: all of it or none.
func (s *Store) SaveSettings(ctx context.Context, set map[string]string, drop []string) error {
	tx, err := s.w.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("catalog: %w", err)
	}
	defer func() { _ = tx.Rollback() }()
	for k, v := range set {
		if _, err := tx.ExecContext(ctx, `INSERT INTO settings (key, value) VALUES (?1, ?2)
			ON CONFLICT (key) DO UPDATE SET value = excluded.value`, k, v); err != nil {
			return fmt.Errorf("catalog: %w", err)
		}
	}
	for _, k := range drop {
		if _, err := tx.ExecContext(ctx, `DELETE FROM settings WHERE key = ?1`, k); err != nil {
			return fmt.Errorf("catalog: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("catalog: %w", err)
	}
	return nil
}
