package catalog

import (
	"context"
	"encoding/json"
	"fmt"

	"github.com/davepintodev/marquee/internal/config"
)

// SavedProfiles returns the profiles saved through the API, by name.
func (s *Store) SavedProfiles(ctx context.Context) (map[string]config.Profile, error) {
	rows, err := s.w.QueryContext(ctx, `SELECT name, body FROM profiles`)
	if err != nil {
		return nil, fmt.Errorf("catalog: %w", err)
	}
	defer func() { _ = rows.Close() }()
	out := map[string]config.Profile{}
	for rows.Next() {
		var name, body string
		if err := rows.Scan(&name, &body); err != nil {
			return nil, fmt.Errorf("catalog: %w", err)
		}
		var p config.Profile
		if err := json.Unmarshal([]byte(body), &p); err != nil {
			return nil, fmt.Errorf("catalog: the saved profile %q is unreadable: %w", name, err)
		}
		out[name] = p
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("catalog: %w", err)
	}
	return out, nil
}

// SaveProfile stores the profile under name, replacing one of that name.
func (s *Store) SaveProfile(ctx context.Context, name string, p config.Profile) error {
	body, err := json.Marshal(p)
	if err != nil {
		return fmt.Errorf("catalog: %w", err)
	}
	if _, err := s.w.ExecContext(ctx, `INSERT INTO profiles (name, body) VALUES (?1, ?2)
		ON CONFLICT (name) DO UPDATE SET body = excluded.body`, name, string(body)); err != nil {
		return fmt.Errorf("catalog: %w", err)
	}
	return nil
}

// DeleteProfile removes the saved profile; one that is not there is not an error.
func (s *Store) DeleteProfile(ctx context.Context, name string) error {
	if _, err := s.w.ExecContext(ctx, `DELETE FROM profiles WHERE name = ?1`, name); err != nil {
		return fmt.Errorf("catalog: %w", err)
	}
	return nil
}

// ProfileTitles counts the titles of each kind by the profile they name; the
// empty name counts the titles that use the default of their kind.
func (s *Store) ProfileTitles(ctx context.Context) (movies, series map[string]int, err error) {
	rows, err := s.r.QueryContext(ctx, `SELECT kind, profile, COUNT(*) FROM titles GROUP BY kind, profile`)
	if err != nil {
		return nil, nil, fmt.Errorf("catalog: %w", err)
	}
	defer func() { _ = rows.Close() }()
	movies, series = map[string]int{}, map[string]int{}
	for rows.Next() {
		var kind, profile string
		var n int
		if err := rows.Scan(&kind, &profile, &n); err != nil {
			return nil, nil, fmt.Errorf("catalog: %w", err)
		}
		if kind == "series" {
			series[profile] = n
		} else {
			movies[profile] = n
		}
	}
	if err := rows.Err(); err != nil {
		return nil, nil, fmt.Errorf("catalog: %w", err)
	}
	return movies, series, nil
}
