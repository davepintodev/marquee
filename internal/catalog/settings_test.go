package catalog_test

import (
	"context"
	"maps"
	"testing"
	"time"
)

func TestSavedSettingsAreKeptDeletedAndStoredAllOrNothing(t *testing.T) {
	t.Parallel()
	s := openAt(t, time.Now())
	ctx := context.Background()
	if got, err := s.Settings(ctx); err != nil || len(got) != 0 {
		t.Fatalf("a fresh database holds no settings: %v %v", got, err)
	}
	if err := s.SaveSettings(ctx, map[string]string{"rescan_interval": "10m", "omdb_key": "", "dry_run": "true"}, nil); err != nil {
		t.Fatal(err)
	}
	if err := s.SaveSettings(ctx, map[string]string{"rescan_interval": "20m"}, []string{"dry_run", "never_saved"}); err != nil {
		t.Fatal(err)
	}
	got, err := s.Settings(ctx)
	want := map[string]string{"rescan_interval": "20m", "omdb_key": ""}
	if err != nil || !maps.Equal(got, want) {
		t.Errorf("settings %v, %v; want %v", got, err, want)
	}
}
