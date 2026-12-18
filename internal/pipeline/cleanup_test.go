package pipeline

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/davepintodev/marquee/internal/catalog"
)

type testDeleter func(context.Context, int) error

func (d testDeleter) DeleteTorrent(ctx context.Context, id int) error { return d(ctx, id) }

func TestCancelledTorrentCleanupSurvivesShutdownAndBacklog(t *testing.T) {
	for _, tc := range []struct {
		name     string
		count    int
		shutdown bool
	}{
		{"shutdown", 2, true},
		{"backlog", 70, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(t.Context(), 8*time.Second)
			defer cancel()
			cat, err := catalog.Open(t.TempDir(), nil)
			if err != nil {
				t.Fatal(err)
			}
			defer func() { _ = cat.Close() }()
			episodes := make([]catalog.NewEpisode, tc.count)
			for i := range episodes {
				episodes[i] = catalog.NewEpisode{Season: 1, Number: i + 1, AirDate: "2026-01-02"}
			}
			title, _, err := cat.Add(ctx, catalog.NewTitle{Kind: "series", TMDBID: 1, Title: "Series", Episodes: episodes})
			if err != nil {
				t.Fatal(err)
			}

			started, release := make(chan struct{}), make(chan struct{})
			deleted := make(chan int, tc.count)
			m := New(Options{Catalog: cat, TempPath: t.TempDir(), Live: Live{DryRun: true, TorBoxCleanup: testDeleter(func(ctx context.Context, id int) error {
				if id == 1 {
					close(started)
					select {
					case <-release:
					case <-ctx.Done():
						return ctx.Err()
					}
				}
				deleted <- id
				return nil
			})}})
			runCtx, stop := context.WithCancel(ctx)
			done := make(chan struct{})
			go func() {
				defer close(done)
				m.Run(runCtx)
			}()
			released := false
			defer func() {
				if !released {
					close(release)
				}
				stop()
				<-done
			}()
			for i := 1; i <= tc.count; i++ {
				id := fmt.Sprintf("episode-%d", i)
				_, err := cat.AddDownload(ctx, catalog.NewDownload{ID: id, TitleID: title.ID, Season: 1, Number: i, PackTorrentID: i})
				if err != nil {
					t.Fatal(err)
				}
				if err := m.Cancel(ctx, id); err != nil {
					t.Fatal(err)
				}
				if i == 1 {
					select {
					case <-started:
					case <-ctx.Done():
						t.Fatal("the first deletion never started")
					}
				}
			}
			if tc.shutdown {
				stop()
			}
			close(release)
			released = true
			seen := make(map[int]bool)
			for len(seen) < tc.count {
				select {
				case id := <-deleted:
					seen[id] = true
				case <-done:
					for len(deleted) > 0 {
						seen[<-deleted] = true
					}
					if len(seen) < tc.count {
						t.Fatalf("shutdown completed after deleting %d of %d torrents", len(seen), tc.count)
					}
				case <-ctx.Done():
					t.Fatalf("deleted %d of %d cancelled torrents", len(seen), tc.count)
				}
			}
		})
	}
}
