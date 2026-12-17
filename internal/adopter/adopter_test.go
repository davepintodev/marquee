package adopter_test

import (
	"context"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"

	"github.com/davepintodev/marquee/internal/adopter"
	"github.com/davepintodev/marquee/internal/catalog"
	"github.com/davepintodev/marquee/internal/metadata"
)

type parallelTMDB struct {
	inFlight atomic.Int32
	peak     atomic.Int32
	mu       sync.Mutex
	seen     int
	release  chan struct{}
}

func (p *parallelTMDB) Search(ctx context.Context, q string) ([]metadata.Summary, error) {
	cur := p.inFlight.Add(1)
	defer p.inFlight.Add(-1)
	for {
		old := p.peak.Load()
		if cur <= old || p.peak.CompareAndSwap(old, cur) {
			break
		}
	}
	p.mu.Lock()
	p.seen++
	if p.seen == 4 {
		close(p.release)
	}
	p.mu.Unlock()
	select {
	case <-p.release:
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	var id int
	_, _ = fmt.Sscanf(q, "Movie %d", &id)
	return []metadata.Summary{{Kind: "movie", TMDBID: id, Title: q, Year: 2020}}, nil
}

func (p *parallelTMDB) Details(_ context.Context, kind string, id int) (metadata.Details, error) {
	return metadata.Details{Kind: kind, TMDBID: id, Title: fmt.Sprintf("Movie %d", id), Year: 2020}, nil
}

func TestStartupAdoptionRunsTMDBCallsWithBoundedParallelism(t *testing.T) {
	dir := t.TempDir()
	movies := filepath.Join(dir, "movies")
	series := filepath.Join(dir, "series")
	for _, d := range []string{movies, series} {
		if err := os.MkdirAll(d, 0o750); err != nil {
			t.Fatal(err)
		}
	}
	for i := 1; i <= 6; i++ {
		folder := filepath.Join(movies, fmt.Sprintf("Movie %d (2020)", i))
		if err := os.MkdirAll(folder, 0o750); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(folder, fmt.Sprintf("Movie %d (2020).mkv", i)), []byte("video"), 0o640); err != nil {
			t.Fatal(err)
		}
	}

	store, err := catalog.Open(filepath.Join(dir, "data"), nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = store.Close() })

	tm := &parallelTMDB{release: make(chan struct{})}
	ad := adopter.New(adopter.Options{
		Catalog: store, TMDB: tm, MoviesPath: movies, SeriesPath: series,
		Log: slog.New(slog.DiscardHandler),
	})
	if err := ad.Run(context.Background()); err != nil {
		t.Fatalf("Run: %v", err)
	}
	if peak := tm.peak.Load(); peak < 2 || peak > 4 {
		t.Errorf("peak TMDB concurrency = %d, want between 2 and 4", peak)
	}
	titles, err := store.List(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if len(titles) != 6 {
		t.Errorf("adopted %d titles, want 6", len(titles))
	}
}
