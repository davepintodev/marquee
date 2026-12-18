package pipeline

import (
	"context"
	"fmt"
	"slices"
	"testing"
	"time"

	"github.com/davepintodev/marquee/internal/catalog"
)

type testDeleter func(context.Context, int) error

func (d testDeleter) DeleteTorrent(ctx context.Context, id int) error { return d(ctx, id) }

func TestShutdownDrainsCleanupUntilTheDeadline(t *testing.T) {
	ctx := t.Context()
	cat, err := catalog.Open(t.TempDir(), nil)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = cat.Close() }()
	title, _, err := cat.Add(ctx, catalog.NewTitle{
		Kind: "series", TMDBID: 1, Title: "Series",
		Episodes: []catalog.NewEpisode{
			{Season: 1, Number: 1, AirDate: "2026-01-02"},
			{Season: 1, Number: 2, AirDate: "2026-01-02"},
		},
	})
	if err != nil {
		t.Fatal(err)
	}

	started, releaseFirst, releaseBlocked := make(chan int, 2), make(chan struct{}, 1), make(chan struct{})
	var deleted []int
	m := New(Options{Catalog: cat, TempPath: t.TempDir(), Live: Live{DryRun: true, TorBoxCleanup: testDeleter(func(ctx context.Context, id int) error {
		started <- id
		switch id {
		case 1:
			select {
			case <-releaseFirst:
				deleted = append(deleted, id)
				return nil
			case <-ctx.Done():
				return ctx.Err()
			}
		default:
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-releaseBlocked:
				return nil
			}
		}
	})}})
	runCtx, stop := context.WithCancel(ctx)
	cleanupCtx, stopCleanup := context.WithCancel(ctx)
	defer stopCleanup()
	done := make(chan struct{})
	go func() {
		defer close(done)
		m.Run(runCtx, cleanupCtx)
	}()
	defer func() {
		select {
		case releaseFirst <- struct{}{}:
		default:
		}
		close(releaseBlocked)
		stop()
		<-done
	}()
	awaitDeletion := func(want int) {
		t.Helper()
		select {
		case got := <-started:
			if got != want {
				t.Fatalf("started deleting torrent %d, want %d", got, want)
			}
		case <-time.After(2 * time.Second):
			t.Fatalf("deletion of torrent %d never started", want)
		}
	}
	for i := 1; i <= 2; i++ {
		id := fmt.Sprintf("episode-%d", i)
		_, err := cat.AddDownload(ctx, catalog.NewDownload{ID: id, TitleID: title.ID, Season: 1, Number: i, PackTorrentID: i})
		if err != nil {
			t.Fatal(err)
		}
		if err := m.Cancel(ctx, id); err != nil {
			t.Fatal(err)
		}
		if i == 1 {
			awaitDeletion(1)
		}
	}
	shutdown := time.AfterFunc(500*time.Millisecond, stopCleanup)
	defer shutdown.Stop()
	stop()
	releaseFirst <- struct{}{}
	awaitDeletion(2)
	select {
	case <-done:
		if !slices.Equal(deleted, []int{1}) {
			t.Fatalf("deleted %v, want only the torrent that completed before the deadline", deleted)
		}
	case <-time.After(time.Second):
		t.Fatal("blocked TorBox deletion held shutdown beyond the grace period")
	}
}
