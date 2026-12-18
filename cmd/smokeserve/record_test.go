package main

import (
	"context"
	"database/sql"
	"path/filepath"
	"testing"

	"github.com/davepintodev/marquee/internal/catalog"
)

func TestRecordImportCreditsTheAdoptedFileToARelease(t *testing.T) {
	t.Parallel()
	data, movies := t.TempDir(), t.TempDir()
	pulp := imported{titleID: "movie-680", release: "Pulp.Fiction.1994.1080p.BluRay", resolution: "1080p", quality: "BluRay", pick: true}
	ctx := context.Background()
	store, err := catalog.Open(data, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = store.Close() }()
	if _, _, err := store.Add(ctx, catalog.NewTitle{Kind: "movie", TMDBID: 680, Title: "Pulp Fiction", Year: 1994, IMDbID: "tt0110912"}); err != nil {
		t.Fatal(err)
	}
	if err := recordImport(data, movies, pulp); err == nil {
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
	if err := recordImport(data, movies, pulp); err != nil {
		t.Fatal(err)
	}
	files, err := store.MediaFiles(ctx, "movie-680")
	f := files[catalog.EpisodeRef{}]
	if err != nil || !f.FromRelease || !f.Picked || f.Release != "Pulp.Fiction.1994.1080p.BluRay" || f.Resolution != "1080p" || f.ImportedAt.IsZero() {
		t.Errorf("the file must come from the recorded release: %+v %v", f, err)
	}
}

func TestRecordImportCreditsAnAdoptedEpisodeToARelease(t *testing.T) {
	t.Parallel()
	data, series := t.TempDir(), t.TempDir()
	ctx := context.Background()
	store, err := catalog.Open(data, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = store.Close() }()
	if _, _, err := store.Add(ctx, catalog.NewTitle{Kind: "series", TMDBID: 1396, Title: "Breaking Bad", Year: 2008,
		Episodes: []catalog.NewEpisode{{Season: 1, Number: 1, Name: "Pilot", AirDate: "2008-01-20"}, {Season: 1, Number: 2, Name: "Cat", AirDate: "2008-01-27"}}}); err != nil {
		t.Fatal(err)
	}
	db, err := sql.Open("sqlite", filepath.Join(data, catalog.FileName))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = db.Close() }()
	if _, err := db.Exec(`UPDATE episodes SET have_file = 1, file_path = 'Breaking Bad/Season 01/e' || number || '.mkv', file_size = 42 WHERE title_id = 'series-1396'`); err != nil {
		t.Fatal(err)
	}
	if err := recordImport(data, series, imported{titleID: "series-1396", episode: "s01e02", release: "Breaking.Bad.S01E02.1080p", resolution: "1080p", quality: "WEB-DL"}); err != nil {
		t.Fatal(err)
	}
	files, err := store.MediaFiles(ctx, "series-1396")
	one, two := files[catalog.EpisodeRef{Season: 1, Number: 1}], files[catalog.EpisodeRef{Season: 1, Number: 2}]
	if err != nil || one.FromRelease || two.Release != "Breaking.Bad.S01E02.1080p" || two.Picked {
		t.Errorf("only the recorded episode comes from a release: %+v %+v %v", one, two, err)
	}
}
