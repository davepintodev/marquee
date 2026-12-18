package catalog_test

import (
	"context"
	"database/sql"
	"errors"
	"path/filepath"
	"testing"
	"time"

	"github.com/davepintodev/marquee/internal/catalog"
)

func TestAListIsRememberedWithItsTimeAndReplacedByTheNextOne(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	at := time.Date(2026, 12, 3, 9, 0, 0, 0, time.UTC)
	s, err := catalog.Open(t.TempDir(), func() time.Time { return at })
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })

	if _, _, found, err := s.CachedList(ctx, "trending"); err != nil || found {
		t.Fatalf("nothing is kept yet: %v %v", found, err)
	}
	if err := s.RememberList(ctx, "trending", []byte(`[1]`)); err != nil {
		t.Fatal(err)
	}
	at = at.Add(time.Hour)
	if err := s.RememberList(ctx, "trending", []byte(`[2]`)); err != nil {
		t.Fatal(err)
	}
	body, when, found, err := s.CachedList(ctx, "trending")
	if err != nil || !found || string(body) != `[2]` || !when.Equal(at) {
		t.Errorf("replaced: %s %v %v %v", body, when, found, err)
	}
}

func TestListsOlderThanAMonthAreForgottenWhenANewOneIsRemembered(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	at := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	s, err := catalog.Open(t.TempDir(), func() time.Time { return at })
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })
	for _, k := range []string{"recommendations/movie-1", "trending"} {
		if err := s.RememberList(ctx, k, []byte(`[]`)); err != nil {
			t.Fatal(err)
		}
	}
	at = at.Add(29 * 24 * time.Hour)
	if err := s.RememberList(ctx, "trending", []byte(`[]`)); err != nil {
		t.Fatal(err)
	}
	if _, _, found, _ := s.CachedList(ctx, "recommendations/movie-1"); !found {
		t.Error("29 days old is kept")
	}
	at = at.Add(3 * 24 * time.Hour)
	if err := s.RememberList(ctx, "trending", []byte(`[]`)); err != nil {
		t.Fatal(err)
	}
	if _, _, found, _ := s.CachedList(ctx, "recommendations/movie-1"); found {
		t.Error("a list unused for a month is forgotten")
	}
	if _, _, found, _ := s.CachedList(ctx, "trending"); !found {
		t.Error("the list just remembered stays")
	}
}

func TestTheExploreCacheMigrationLeavesEarlierRowsAlone(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	dir := t.TempDir()
	s, err := catalog.Open(dir, nil)
	if err != nil {
		t.Fatal(err)
	}
	title := addMovie(t, s, 1)
	if err := s.RememberAbout(ctx, title, []byte(`{"a":1}`), nil); err != nil {
		t.Fatal(err)
	}
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	db, err := sql.Open("sqlite", filepath.Join(dir, catalog.FileName))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`ALTER TABLE downloads DROP COLUMN picked; DROP TABLE not_interested; DROP TABLE explore_cache; PRAGMA user_version = 22`); err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}

	s, err = catalog.Open(dir, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })
	if _, err := s.Get(ctx, title); err != nil {
		t.Errorf("the title written before the migration: %v", err)
	}
	if _, _, found, _ := s.CachedAbout(ctx, title); !found {
		t.Error("the details kept before the migration are gone")
	}
	if err := s.RememberList(ctx, "trending", []byte(`[]`)); err != nil {
		t.Fatal(err)
	}
}

func TestTheNotInterestedMigrationLeavesEarlierRowsAloneAndTheMarksSurviveAReopen(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	dir := t.TempDir()
	s, err := catalog.Open(dir, nil)
	if err != nil {
		t.Fatal(err)
	}
	title := addMovie(t, s, 1)
	if err := s.RememberList(ctx, "trending", []byte(`[]`)); err != nil {
		t.Fatal(err)
	}
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	db, err := sql.Open("sqlite", filepath.Join(dir, catalog.FileName))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`ALTER TABLE downloads DROP COLUMN picked; DROP TABLE not_interested; PRAGMA user_version = 23`); err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}

	s, err = catalog.Open(dir, nil)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.Get(ctx, title); err != nil {
		t.Errorf("the title written before the migration: %v", err)
	}
	if _, _, found, _ := s.CachedList(ctx, "trending"); !found {
		t.Error("the list kept before the migration is gone")
	}
	if err := s.HideTitle(ctx, "movie-9"); err != nil {
		t.Fatal(err)
	}
	if err := s.HideTitle(ctx, title); !errors.Is(err, catalog.ErrInLibrary) {
		t.Errorf("a library title: %v", err)
	}
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	s, err = catalog.Open(dir, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })
	hidden, err := s.HiddenTitles(ctx)
	if err != nil || len(hidden) != 1 || !hidden["movie-9"] {
		t.Errorf("hidden after reopening: %v %v", hidden, err)
	}
}
