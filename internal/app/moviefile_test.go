package app_test

import (
	"testing"
	"time"
)

func TestAnImportedMovieShowsItsFileAndTheReleaseItCameFrom(t *testing.T) {
	parallelService(t)
	r, data := downloadedDune(t)
	file, ok := r.mustCall("GET", "/api/titles/movie-438631", "", 200)["file"].(map[string]any)
	if !ok {
		t.Fatal("a movie with its file on disk answers its file")
	}
	if file["name"] != "Dune (2021) [WEBDL-1080p].mkv" || file["sizeBytes"] != float64(len(data)) {
		t.Errorf("name and size: %v", file)
	}
	if file["release"] != "Dune.2021.1080p.WEB-DL" || file["quality"] != "WEB-DL" || file["resolution"] != "1080p" {
		t.Errorf("what the download knew: %v", file)
	}
	at, err := time.Parse(time.RFC3339Nano, file["importedAt"].(string))
	if err != nil || at.IsZero() {
		t.Errorf("importedAt: %v", file["importedAt"])
	}
}

func TestAnAdoptedMovieShowsOnlyWhatTheLibraryKnows(t *testing.T) {
	parallelService(t)
	s, _ := startFiles(t, false)
	file, ok := s.mustCall("GET", "/api/titles/movie-438631", "", 200)["file"].(map[string]any)
	if !ok {
		t.Fatal("an adopted movie answers its file")
	}
	keys := []string{}
	for k := range file {
		keys = append(keys, k)
	}
	if file["name"] != "Dune (2021) [Bluray-1080p].mkv" || len(keys) != 2 || file["sizeBytes"] == nil {
		t.Errorf("only name and size, nothing guessed: %v", file)
	}
}

func TestAMovieWithoutAFileAndASeriesAnswerNoFile(t *testing.T) {
	parallelService(t)
	s, _ := startFiles(t, false)
	s.mustCall("POST", "/api/titles/movie-438631/wrong-file", `{"reSearch":false}`, 200)
	for _, id := range []string{"movie-438631", "series-1622"} {
		if f, ok := s.mustCall("GET", "/api/titles/"+id, "", 200)["file"]; ok {
			t.Errorf("%s: %v", id, f)
		}
	}
}
