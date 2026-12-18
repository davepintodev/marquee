package catalog_test

import (
	"context"
	"testing"
	"time"

	"github.com/davepintodev/marquee/internal/catalog"
)

func signalled(ch <-chan struct{}) bool {
	select {
	case <-ch:
		return true
	default:
		return false
	}
}

func house() catalog.NewTitle {
	return catalog.NewTitle{Kind: "series", TMDBID: 1, Title: "House", Episodes: houseEpisodes()}
}

func TestChangesSignalsEachCommittedWriteAndTheSearchingState(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	s := openAt(t, time.Date(2026, 11, 18, 12, 0, 0, 0, time.UTC))
	ch, stop := s.Changes()
	defer stop()

	if signalled(ch) {
		t.Fatal("a signal before anything changed")
	}
	if _, _, err := s.Add(ctx, house()); err != nil {
		t.Fatal(err)
	}
	if !signalled(ch) {
		t.Error("adding a title (a transaction) was not signalled")
	}
	if _, err := s.SetEpisodeMonitored(ctx, "series-1", 1, 1, false); err != nil {
		t.Fatal(err)
	}
	if !signalled(ch) {
		t.Error("a monitored change was not signalled")
	}
	if err := s.SetSourceBackoff(ctx, 1, time.Now()); err != nil {
		t.Fatal(err)
	}
	if !signalled(ch) {
		t.Error("a plain statement was not signalled")
	}
	done := s.Searching("series-1", 1, 1)
	if !signalled(ch) {
		t.Error("a search starting was not signalled")
	}
	done()
	if !signalled(ch) {
		t.Error("a search ending was not signalled")
	}
	s.Hold("series-1", 1, 1)
	if !signalled(ch) {
		t.Error("a hold was not signalled")
	}
	s.ReleaseHolds()
	if !signalled(ch) {
		t.Error("releasing holds was not signalled")
	}
	s.ReleaseHolds()
	if signalled(ch) {
		t.Error("releasing nothing was signalled")
	}
}

func TestChangesSkipsAFailedWriteAndTheByteCounter(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	s := openAt(t, time.Date(2026, 11, 18, 12, 0, 0, 0, time.UTC))
	if _, _, err := s.Add(ctx, house()); err != nil {
		t.Fatal(err)
	}
	ch, stop := s.Changes()
	defer stop()

	if _, err := s.SetSeasonMonitored(ctx, "series-1", 9, true); err == nil {
		t.Fatal("an unknown season was accepted")
	}
	if signalled(ch) {
		t.Error("a rolled-back write was signalled")
	}
	if err := s.SetDownloadProgress(ctx, "nope", 1, 2); err == nil {
		t.Fatal("progress of no download was accepted")
	}
	if signalled(ch) {
		t.Error("a byte counter was signalled")
	}
}

func TestNextDueIsTheSoonestMomentTheClockMakesSomethingWanted(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	now := time.Date(2026, 11, 18, 12, 0, 0, 0, time.UTC)
	s := openAt(t, now)

	if due, err := s.NextDue(ctx, now); err != nil || !due.IsZero() {
		t.Fatalf("an empty library has %v due (err %v)", due, err)
	}
	show := catalog.NewTitle{Kind: "series", TMDBID: 1, Title: "House", Episodes: []catalog.NewEpisode{
		{Season: 1, Number: 1, Name: "One", AirDate: "2005-01-01"},
		{Season: 1, Number: 2, Name: "Future", AirDate: "2026-12-01"},
		{Season: 1, Number: 3, Name: "Later", AirDate: "2027-01-01"},
	}}
	if _, _, err := s.Add(ctx, show); err != nil {
		t.Fatal(err)
	}
	if err := s.DeferRefresh(ctx, "series-1", now.Add(30*24*time.Hour)); err != nil {
		t.Fatal(err)
	}
	check := func(what string, want time.Time) {
		t.Helper()
		got, err := s.NextDue(ctx, now)
		if err != nil || !got.Equal(want) {
			t.Errorf("%s: next due %v (err %v), want %v", what, got, err, want)
		}
	}
	check("an episode airing first", time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC))

	target := catalog.Target{TitleID: "series-1", Season: 1, Number: 1}
	if err := s.SetSchedule(ctx, target, catalog.Schedule{Attempts: 1, NextAt: now.Add(time.Hour)}); err != nil {
		t.Fatal(err)
	}
	check("a wanted episode's next search", now.Add(time.Hour))

	if err := s.SetSourceBackoff(ctx, 2, now.Add(10*time.Minute)); err != nil {
		t.Fatal(err)
	}
	check("the source's backoff ending", now.Add(10*time.Minute))
	if err := s.SetSourceBackoff(ctx, 0, time.Time{}); err != nil {
		t.Fatal(err)
	}

	if err := s.DeferRefresh(ctx, "series-1", now.Add(5*time.Minute)); err != nil {
		t.Fatal(err)
	}
	check("a series refresh", now.Add(5*time.Minute))

	off := false
	if _, err := s.Update(ctx, "series-1", catalog.Patch{Monitored: &off}); err != nil {
		t.Fatal(err)
	}
	check("an unmonitored series waits for nothing", time.Time{})
}
