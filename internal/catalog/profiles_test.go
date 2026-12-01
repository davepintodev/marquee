package catalog_test

import (
	"context"
	"reflect"
	"testing"
	"time"

	"github.com/davepintodev/marquee/internal/catalog"
	"github.com/davepintodev/marquee/internal/config"
)

func TestSavedProfilesAreKeptReplacedAndDeleted(t *testing.T) {
	s := openAt(t, time.Now())
	ctx := context.Background()
	if got, err := s.SavedProfiles(ctx); err != nil || len(got) != 0 {
		t.Fatalf("a fresh database holds no profiles: %v %v", got, err)
	}
	low := config.Profile{Qualities: []string{"WEBDL-720p"}, SizeLimits: config.SizeLimits{MaxMB: 4000}, AudioLanguages: []string{"es"}}
	if err := s.SaveProfile(ctx, "low", low); err != nil {
		t.Fatal(err)
	}
	if err := s.SaveProfile(ctx, "high", config.Profile{Qualities: []string{"WEBDL-1080p"}, Reject: []string{"truehd"}}); err != nil {
		t.Fatal(err)
	}
	low.Qualities = []string{"WEBDL-720p", "HDTV-720p"}
	if err := s.SaveProfile(ctx, "low", low); err != nil {
		t.Fatal(err)
	}
	got, err := s.SavedProfiles(ctx)
	if err != nil || len(got) != 2 || !reflect.DeepEqual(got["low"], low) || got["high"].Reject[0] != "truehd" {
		t.Fatalf("profiles %+v, %v", got, err)
	}
	if err := s.DeleteProfile(ctx, "low"); err != nil {
		t.Fatal(err)
	}
	if err := s.DeleteProfile(ctx, "never-saved"); err != nil {
		t.Errorf("deleting what is not there is not an error: %v", err)
	}
	if got, _ := s.SavedProfiles(ctx); len(got) != 1 || got["high"].Qualities[0] != "WEBDL-1080p" {
		t.Errorf("after the delete: %+v", got)
	}
}

func TestProfileTitlesCountsTitlesByKindAndTheProfileTheyNameAndIgnoresTheRest(t *testing.T) {
	s := openAt(t, time.Now())
	ctx := context.Background()
	for _, n := range []catalog.NewTitle{
		{Kind: "movie", TMDBID: 1, Title: "A", Profile: "low"},
		{Kind: "movie", TMDBID: 2, Title: "B", Profile: "low"},
		{Kind: "movie", TMDBID: 3, Title: "C"},
		{Kind: "series", TMDBID: 4, Title: "D", Profile: "low", Monitor: "none"},
		{Kind: "series", TMDBID: 5, Title: "E", Monitor: "none"},
	} {
		if _, _, err := s.Add(ctx, n); err != nil {
			t.Fatal(err)
		}
	}
	movies, series, err := s.ProfileTitles(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(movies, map[string]int{"low": 2, "": 1}) || !reflect.DeepEqual(series, map[string]int{"low": 1, "": 1}) {
		t.Errorf("movies %v, series %v", movies, series)
	}
}
