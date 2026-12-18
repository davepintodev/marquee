package catalog_test

import (
	"context"
	"database/sql"
	"fmt"
	"path/filepath"
	"testing"
	"time"

	"github.com/davepintodev/marquee/internal/catalog"
)

func TestPauseAllSurvivesReopeningTheCatalogAndAnOlderLibraryStartsWithItOff(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	now := func() time.Time { return time.Date(2026, 11, 25, 12, 0, 0, 0, time.UTC) }
	dir := t.TempDir()
	s, err := catalog.Open(dir, now)
	if err != nil {
		t.Fatal(err)
	}
	addHouse(t, s)
	queueUncached(t, s, "a", 1)
	if _, err := s.SetPausedAll(ctx, true); err != nil {
		t.Fatal(err)
	}
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	s, err = catalog.Open(dir, now)
	if err != nil {
		t.Fatal(err)
	}
	if on, err := s.PausedAll(ctx); err != nil || !on {
		t.Fatalf("after reopening: %v, %v", on, err)
	}
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}

	db, err := sql.Open("sqlite", filepath.Join(dir, catalog.FileName))
	if err != nil {
		t.Fatal(err)
	}
	var have int
	if err := db.QueryRow(`PRAGMA user_version`).Scan(&have); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(dropTitleNames + `DROP TABLE pause_all`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(fmt.Sprintf(`PRAGMA user_version = %d`, have-8)); err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	s, err = catalog.Open(dir, now)
	if err != nil {
		t.Fatalf("the migration must run on a library with downloads: %v", err)
	}
	t.Cleanup(func() { _ = s.Close() })
	if on, err := s.PausedAll(ctx); err != nil || on {
		t.Errorf("an older library starts with Pause all %v, %v", on, err)
	}
	if d, err := s.GetDownload(ctx, "a"); err != nil || d.State != catalog.StateQueued {
		t.Errorf("the migration changed a download: %+v, %v", d, err)
	}
}
