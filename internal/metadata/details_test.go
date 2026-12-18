package metadata_test

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"testing"
	"time"

	"github.com/davepintodev/marquee/internal/config"
	"github.com/davepintodev/marquee/internal/metadata"
	"github.com/davepintodev/marquee/internal/tmdbfake"
)

func longSeries(seasons int) tmdbfake.Title {
	t := tmdbfake.Title{Kind: "series", ID: 456, Name: "Long Runner", Date: "1989-12-17", IMDb: "tt0096697", TVDB: 71663}
	for n := seasons; n >= 1; n-- {
		t.Seasons = append(t.Seasons, tmdbfake.Season{Number: n, Episodes: []tmdbfake.Episode{
			{Number: 1, Name: fmt.Sprintf("S%d premiere", n), AirDate: fmt.Sprintf("%d-09-01", 1989+n)},
			{Number: 2, Name: fmt.Sprintf("S%d second", n)},
		}})
	}
	t.Seasons = append(t.Seasons, tmdbfake.Season{Number: 0, Episodes: []tmdbfake.Episode{{Number: 1, Name: "Special"}}})
	return t
}

func client(f *tmdbfake.Fake) *metadata.Client {
	return metadata.New(metadata.Options{APIBase: f.APIBase(), ImageBase: f.ImageBase(), Key: config.Secret(tmdbfake.Key), Timeout: 5 * time.Second})
}

func TestDetailsFetchesSeasonsSideBySideInOrder(t *testing.T) {
	t.Parallel()
	f := tmdbfake.New()
	defer f.Close()
	f.Add(longSeries(24))
	const latency = 60 * time.Millisecond
	f.Slow("/3/tv/456/season/", latency)

	start := time.Now()
	d, err := client(f).Details(context.Background(), "series", 456)
	took := time.Since(start)
	if err != nil {
		t.Fatal(err)
	}
	if len(d.Seasons) != 24 {
		t.Fatalf("got %d seasons, want 24 (no specials)", len(d.Seasons))
	}
	for i, s := range d.Seasons {
		if s.Number != 24-i || len(s.Episodes) != 2 || s.Episodes[0].Name != fmt.Sprintf("S%d premiere", s.Number) {
			t.Fatalf("season %d = %+v, want TMDB's order (24 down to 1) with its own episodes", i, s)
		}
	}
	if peak := f.PeakSlow(); peak < 2 || peak > 8 {
		t.Errorf("at most %d season requests were open at once, want a bounded pool of 2 to 8", peak)
	}
	if sequential := 24 * latency; took > sequential/2 {
		t.Errorf("Details took %v; one season at a time takes %v", took, sequential)
	}
}

func TestDetailsFailsWholeWhenOneSeasonFails(t *testing.T) {
	t.Parallel()
	f := tmdbfake.New()
	defer f.Close()
	f.Add(longSeries(12))
	f.Down("/3/tv/456/season/7", http.StatusServiceUnavailable)

	_, err := client(f).Details(context.Background(), "series", 456)
	if !errors.Is(err, metadata.ErrUnavailable) {
		t.Fatalf("err = %v, want ErrUnavailable", err)
	}
}

func TestDetailsOfASeriesWithNoSeasonsHasNone(t *testing.T) {
	t.Parallel()
	f := tmdbfake.New()
	defer f.Close()
	f.Add(tmdbfake.Title{Kind: "series", ID: 9, Name: "Announced"})
	d, err := client(f).Details(context.Background(), "series", 9)
	if err != nil || len(d.Seasons) != 0 {
		t.Fatalf("Details = %+v, %v", d.Seasons, err)
	}
}

func TestPingAsksTMDBForItsConfigurationOnly(t *testing.T) {
	t.Parallel()
	f := tmdbfake.New()
	defer f.Close()
	c := client(f)
	if err := c.Ping(context.Background()); err != nil {
		t.Fatal(err)
	}
	if f.Hits("/3/configuration") != 1 || f.Hits("/3/trending") != 0 {
		t.Errorf("Ping hits: configuration %d, trending %d", f.Hits("/3/configuration"), f.Hits("/3/trending"))
	}
	f.Down("", http.StatusUnauthorized)
	if err := c.Ping(context.Background()); !errors.Is(err, metadata.ErrRejected) {
		t.Errorf("Ping with a refused key = %v", err)
	}
}
