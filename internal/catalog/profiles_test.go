package catalog_test

import (
	"context"
	"reflect"
	"testing"
	"time"

	"github.com/davepintodev/marquee/internal/catalog"
)

func TestProfileTitlesCountsTitlesByKindAndTheProfileTheyNameAndIgnoresTheRest(t *testing.T) {
	t.Parallel()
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
