package adopter_test

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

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
	timer := time.NewTimer(500 * time.Millisecond)
	defer timer.Stop()
	select {
	case <-p.release:
	case <-timer.C:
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
	t.Parallel()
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
	if peak := tm.peak.Load(); peak != 4 {
		t.Errorf("peak TMDB concurrency = %d, want 4", peak)
	}
	titles, err := store.List(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if len(titles) != 6 {
		t.Errorf("adopted %d titles, want 6", len(titles))
	}
}

type failingTMDB struct {
	err        error
	movie1In   chan struct{}
	movie2Done chan struct{}
}

func (f *failingTMDB) Search(ctx context.Context, q string) ([]metadata.Summary, error) {
	switch q {
	case "Movie 1":
		close(f.movie1In)
		<-ctx.Done()
		return nil, ctx.Err()
	case "Movie 3":
		for _, ch := range []<-chan struct{}{f.movie1In, f.movie2Done} {
			select {
			case <-ch:
			case <-ctx.Done():
				return nil, ctx.Err()
			}
		}
		return nil, f.err
	default:
		var id int
		_, _ = fmt.Sscanf(q, "Movie %d", &id)
		return []metadata.Summary{{Kind: "movie", TMDBID: id, Title: q, Year: 2020}}, nil
	}
}

func (f *failingTMDB) Details(_ context.Context, kind string, id int) (metadata.Details, error) {
	if id == 2 {
		defer close(f.movie2Done)
	}
	return metadata.Details{Kind: kind, TMDBID: id, Title: fmt.Sprintf("Movie %d", id), Year: 2020}, nil
}

func TestAdoptUnclaimedReturnsRealErrorNotSecondaryCancelAndKeepsEarlierTitles(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	movies := filepath.Join(dir, "movies")
	series := filepath.Join(dir, "series")
	for _, d := range []string{movies, series} {
		if err := os.MkdirAll(d, 0o750); err != nil {
			t.Fatal(err)
		}
	}
	for i := 1; i <= 3; i++ {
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

	wantErr := errors.New("tmdb 503 service unavailable")
	tm := &failingTMDB{err: wantErr, movie1In: make(chan struct{}), movie2Done: make(chan struct{})}
	ad := adopter.New(adopter.Options{
		Catalog: store, TMDB: tm, MoviesPath: movies, SeriesPath: series,
		Log: slog.New(slog.DiscardHandler),
	})
	err = ad.Run(context.Background())
	if err == nil {
		t.Fatal("expected error from Run")
	}
	if !errors.Is(err, wantErr) || strings.Contains(err.Error(), "context canceled") {
		t.Errorf("Run error = %v, want %v (not secondary context canceled)", err, wantErr)
	}
	if _, gerr := store.Get(context.Background(), "movie-2"); gerr != nil {
		t.Errorf("movie-2 resolved before the failing folder and should be kept: %v", gerr)
	}
}
