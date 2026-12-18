package catalog_test

import (
	"context"
	"database/sql"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/davepintodev/marquee/internal/catalog"
)

func TestQueryPlansUseIndexesWithNoScanOrTempBTree(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	now := time.Date(2026, 12, 17, 12, 0, 0, 0, time.UTC)
	s := openAt(t, now)

	if _, _, err := s.Add(ctx, catalog.NewTitle{
		Kind: "series", TMDBID: 100, Title: "Show",
		Episodes: []catalog.NewEpisode{
			{Season: 1, Number: 1, Name: "One", AirDate: "2026-01-01"},
			{Season: 1, Number: 2, Name: "Two", AirDate: "2026-01-08"},
		},
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.AddDownload(ctx, catalog.NewDownload{
		ID: "dl-1", TitleID: "series-100", Season: 1, Number: 1,
		Release:  catalog.ReleaseID{InfoHash: "aaa", FileName: "a.mkv", Size: 100},
		Uncached: true, PackTorrentID: 42,
	}); err != nil {
		t.Fatal(err)
	}
	if err := s.FinishDownload(ctx, "dl-1", catalog.File{Path: "Show/S01E01.mkv", Size: 100}); err != nil {
		t.Fatal(err)
	}
	if err := s.AddActivity(ctx, catalog.Activity{TitleID: "series-100", Season: 1, Number: 1, Kind: catalog.ActivitySearched, Message: "searched"}); err != nil {
		t.Fatal(err)
	}
	if err := s.RememberAbout(ctx, "series-100", []byte(`{}`), nil); err != nil {
		t.Fatal(err)
	}
	if err := s.RememberList(ctx, "trending", []byte(`[]`)); err != nil {
		t.Fatal(err)
	}

	prod := catalog.ProductionQueries()
	queries := []struct {
		name string
		args []any
	}{
		{name: "TorrentUsers", args: []any{42, "other"}},
		{name: "FinishedDownloads by title", args: []any{"series-100"}},
		{name: "historyDownloads by title", args: []any{"series-100", 50}},
		{name: "MediaFiles", args: []any{"series-100"}},
		{name: "historyNotes by title", args: []any{"series-100", 50}},
		{name: "about_cache prune", args: []any{now.Add(-30 * 24 * time.Hour).UnixMilli()}},
		{name: "explore_cache prune", args: []any{now.Add(-30 * 24 * time.Hour).UnixMilli()}},
		{name: "wanted episodes (monitored)", args: []any{now.UnixMilli(), now.UTC().Format(time.DateOnly)}},
		{name: "wanted episodes (forced)", args: []any{now.UnixMilli(), now.UTC().Format(time.DateOnly)}},
		{name: "RefreshDue", args: []any{now.UnixMilli()}},
		{name: "Retryable", args: []any{"dl-1"}},
	}

	for _, tc := range queries {
		t.Run(tc.name, func(t *testing.T) {
			q, ok := prod[tc.name]
			if !ok {
				t.Fatalf("missing production query %q", tc.name)
			}
			plan, err := s.ExplainQueryPlan(ctx, q, tc.args...)
			if err != nil {
				t.Fatalf("explain: %v", err)
			}
			joined := strings.Join(plan, "\n")
			for _, line := range plan {
				if strings.Contains(line, "SCAN ") && !strings.Contains(line, "VIRTUAL TABLE INDEX") {
					t.Errorf("unexpected table scan in plan:\n%s", joined)
				}
				if strings.Contains(line, "USE TEMP B-TREE FOR ORDER BY") {
					t.Errorf("unexpected temp B-tree sort in plan:\n%s", joined)
				}
			}
		})
	}
}

func TestStoreConfiguresCacheSizeAndTempStorePragmas(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	s := openAt(t, time.Date(2026, 12, 17, 12, 0, 0, 0, time.UTC))
	wCache, wTemp, rCache, rTemp, err := s.PragmaValues(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if wCache != -16000 || rCache != -16000 {
		t.Errorf("cache_size writer=%d reader=%d, want -16000", wCache, rCache)
	}
	if wTemp != 2 || rTemp != 2 {
		t.Errorf("temp_store writer=%d reader=%d, want 2 (MEMORY)", wTemp, rTemp)
	}
}

func TestIndexMigrationOnExistingMixedDatabase(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	now := time.Date(2026, 12, 17, 12, 0, 0, 0, time.UTC)
	dir := t.TempDir()
	s, err := catalog.Open(dir, func() time.Time { return now })
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.Add(ctx, catalog.NewTitle{
		Kind: "series", TMDBID: 10, Title: "Show",
		Episodes: []catalog.NewEpisode{
			{Season: 1, Number: 1, Name: "One", AirDate: "2026-01-01"},
			{Season: 1, Number: 2, Name: "Two", AirDate: "2026-01-08"},
		},
	}); err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.Add(ctx, catalog.NewTitle{Kind: "movie", TMDBID: 20, Title: "Film"}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.AddDownload(ctx, catalog.NewDownload{
		ID: "dl-1", TitleID: "series-10", Season: 1, Number: 1,
		Release:  catalog.ReleaseID{InfoHash: "aaa", FileName: "a.mkv", Size: 100},
		Uncached: true, PackTorrentID: 99,
	}); err != nil {
		t.Fatal(err)
	}
	if err := s.AddActivity(ctx, catalog.Activity{TitleID: "series-10", Kind: catalog.ActivitySearched, Message: "m"}); err != nil {
		t.Fatal(err)
	}
	if err := s.RememberAbout(ctx, "series-10", []byte(`{}`), []catalog.PersonPhoto{{ID: 1, Path: "/p.jpg"}}); err != nil {
		t.Fatal(err)
	}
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
	if _, err := db.Exec(`DROP INDEX downloads_by_torbox_torrent; DROP INDEX downloads_finished_by_title; DROP INDEX activity_by_title_at; DROP INDEX about_cache_by_fetched; DROP INDEX explore_cache_by_fetched; DROP INDEX episodes_wanted; DROP INDEX schedule_forced; DROP INDEX series_refresh_by_due; PRAGMA user_version = 25`); err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}

	s, err = catalog.Open(dir, func() time.Time { return now })
	if err != nil {
		t.Fatalf("reopening to apply index migration: %v", err)
	}
	t.Cleanup(func() { _ = s.Close() })

	users, err := s.TorrentUsers(ctx, 99, "other")
	if err != nil || len(users) != 1 || users[0] != "dl-1" {
		t.Errorf("TorrentUsers after migration = %v, %v", users, err)
	}
	if zero, err := s.TorrentUsers(ctx, 0, "other"); err != nil || len(zero) != 0 {
		t.Errorf("TorrentUsers(0) = %v, %v", zero, err)
	}
}

func TestHasActivityAndRememberPeople(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	s := openAt(t, time.Date(2026, 12, 17, 12, 0, 0, 0, time.UTC))
	if _, _, err := s.Add(ctx, catalog.NewTitle{Kind: "movie", TMDBID: 1, Title: "Film"}); err != nil {
		t.Fatal(err)
	}
	if err := s.AddActivity(ctx, catalog.Activity{TitleID: "movie-1", Kind: catalog.ActivitySearched, Message: "m"}); err != nil {
		t.Fatal(err)
	}
	all, err := s.Activities(ctx, "movie-1")
	if err != nil || len(all) != 1 {
		t.Fatalf("activities: %v %v", all, err)
	}
	if ok, err := s.HasActivity(ctx, all[0].ID); err != nil || !ok {
		t.Errorf("HasActivity(existing) = %v, %v", ok, err)
	}
	if ok, err := s.HasActivity(ctx, "does-not-exist"); err != nil || ok {
		t.Errorf("HasActivity(missing) = %v, %v", ok, err)
	}

	if err := s.RememberPeople(ctx, nil); err != nil {
		t.Fatalf("RememberPeople(nil): %v", err)
	}
	if err := s.RememberPeople(ctx, []catalog.PersonPhoto{{ID: 10, Path: "/a.jpg"}, {ID: 20, Path: "/b.jpg"}}); err != nil {
		t.Fatalf("RememberPeople: %v", err)
	}
	if err := s.RememberPeople(ctx, []catalog.PersonPhoto{{ID: 10, Path: "/a2.jpg"}}); err != nil {
		t.Fatalf("RememberPeople update: %v", err)
	}
	if p, ok, err := s.PersonPhotoPath(ctx, 10); err != nil || !ok || p != "/a2.jpg" {
		t.Errorf("person 10 = %q %v %v", p, ok, err)
	}
	if p, ok, err := s.PersonPhotoPath(ctx, 20); err != nil || !ok || p != "/b.jpg" {
		t.Errorf("person 20 = %q %v %v", p, ok, err)
	}
}
