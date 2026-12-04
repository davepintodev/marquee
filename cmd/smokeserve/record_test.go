package main

import (
	"context"
	"database/sql"
	"path/filepath"
	"testing"

	"github.com/davepintodev/marquee/internal/catalog"
)

func TestRecordImportCreditsTheAdoptedFileToARelease(t *testing.T) {
	data, movies := t.TempDir(), t.TempDir()
	ctx := context.Background()
	store, err := catalog.Open(data, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = store.Close() }()
	if _, _, err := store.Add(ctx, catalog.NewTitle{Kind: "movie", TMDBID: 680, Title: "Pulp Fiction", Year: 1994, IMDbID: "tt0110912"}); err != nil {
		t.Fatal(err)
	}
	if err := recordImport(data, movies, "movie-680", "Pulp.Fiction.1994.1080p.BluRay", "1080p", "BluRay"); err == nil {
		t.Error("a movie without a file must be refused")
	}

	db, err := sql.Open("sqlite", filepath.Join(data, catalog.FileName))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = db.Close() }()
	if _, err := db.Exec(`UPDATE titles SET have_file = 1, file_path = 'Pulp Fiction (1994)/Pulp Fiction (1994).mkv', file_size = 42 WHERE id = 'movie-680'`); err != nil {
		t.Fatal(err)
	}
	if err := recordImport(data, movies, "movie-680", "Pulp.Fiction.1994.1080p.BluRay", "1080p", "BluRay"); err != nil {
		t.Fatal(err)
	}
	f, ok, err := store.MovieFileOf(ctx, "movie-680")
	if err != nil || !ok || !f.FromRelease || f.Release != "Pulp.Fiction.1994.1080p.BluRay" || f.Resolution != "1080p" || f.ImportedAt.IsZero() {
		t.Errorf("the file must come from the recorded release: %+v %v %v", f, ok, err)
	}
}
