package subfit_test

import (
	"context"
	"fmt"
	"testing"

	"github.com/davepintodev/marquee/internal/config"
	"github.com/davepintodev/marquee/internal/subfit"
	"github.com/davepintodev/marquee/internal/subfitfake"
)

func TestStatusAsksInChunksOfFiveHundredAndOnlyOnceForARepeatedFile(t *testing.T) {
	t.Parallel()
	sf := subfitfake.New()
	t.Cleanup(sf.Close)
	r, err := subfit.NewReader(subfit.Options{URL: config.Secret(sf.URL)})
	if err != nil {
		t.Fatal(err)
	}
	var files []subfit.File
	for i := range 1200 {
		p := fmt.Sprintf("Show/Season 01/Show - S01E%04d.mkv", i)
		files = append(files, subfit.File{Library: "series", Path: p})
		if i%7 == 0 {
			sf.SetFile("series", p, subfitfake.File{State: "synced"})
		}
	}
	files = append(files, files[0])

	got, err := r.Status(context.Background(), files)
	if err != nil {
		t.Fatal(err)
	}
	if want := (1199 / 7) + 1; len(got) != want {
		t.Errorf("%d files known, want %d", len(got), want)
	}
	var sizes []int
	for _, q := range sf.StatusRequests() {
		sizes = append(sizes, len(q))
	}
	if fmt.Sprint(sizes) != "[500 500 200]" {
		t.Errorf("request sizes %v, want [500 500 200]", sizes)
	}
}

func TestStatusLeavesOutWhatSubfitDoesNotKnowAndAStateItDoesNotMean(t *testing.T) {
	t.Parallel()
	sf := subfitfake.New()
	t.Cleanup(sf.Close)
	sf.SetFile("movies", "A/a.mkv", subfitfake.File{State: "skipped", ProcessedAt: "not a time"})
	sf.SetFile("movies", "B/b.mkv", subfitfake.File{State: "whatever"})
	r, err := subfit.NewReader(subfit.Options{URL: config.Secret(sf.URL)})
	if err != nil {
		t.Fatal(err)
	}
	got, err := r.Status(context.Background(), []subfit.File{{Library: "movies", Path: "A/a.mkv"}, {Library: "movies", Path: "B/b.mkv"}, {Library: "movies", Path: "C/c.mkv"}})
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 1 || got[0].Path != "A/a.mkv" || got[0].State != "skipped" || !got[0].ProcessedAt.IsZero() {
		t.Errorf("got %+v", got)
	}
}

func TestNewReaderRefusesAnAddressThatIsNotHTTP(t *testing.T) {
	t.Parallel()
	if _, err := subfit.NewReader(subfit.Options{URL: "ftp://x"}); err == nil {
		t.Error("an ftp address was accepted")
	}
}
