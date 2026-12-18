package catalog_test

import (
	"context"
	"fmt"
	"reflect"
	"testing"
	"time"

	"github.com/davepintodev/marquee/internal/catalog"
)

func TestLookupBadgesGivesWhatListGivesForTheTitlesAsked(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	s := openAt(t, time.Date(2026, 12, 15, 12, 0, 0, 0, time.UTC))
	add := func(n catalog.NewTitle) {
		t.Helper()
		if _, _, err := s.Add(ctx, n); err != nil {
			t.Fatal(err)
		}
	}
	add(catalog.NewTitle{Kind: "movie", TMDBID: 1, Title: "Kept", IMDbID: "tt1"})
	add(catalog.NewTitle{Kind: "series", TMDBID: 2, Title: "Show", Episodes: []catalog.NewEpisode{
		{Season: 1, Number: 1, Name: "Aired", AirDate: "2026-01-01"},
		{Season: 1, Number: 2, Name: "Later", AirDate: "2027-01-01"},
	}})
	add(catalog.NewTitle{Kind: "movie", TMDBID: 3, Title: "Other"})

	all, err := s.List(ctx)
	if err != nil {
		t.Fatal(err)
	}
	byID := map[string]catalog.Title{}
	for _, ti := range all {
		byID[ti.ID] = ti
	}
	got, err := s.LookupBadges(ctx, []string{"series-2", "movie-1", "movie-1", "movie-404"})
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 {
		t.Fatalf("got %v, want the two library titles asked for", got)
	}
	for _, id := range []string{"movie-1", "series-2"} {
		if !reflect.DeepEqual(got[id], byID[id]) {
			t.Errorf("%s = %+v, List gives %+v", id, got[id], byID[id])
		}
	}

	if none, err := s.LookupBadges(ctx, nil); err != nil || len(none) != 0 {
		t.Errorf("no ids = %v, %v", none, err)
	}
	var many []string
	for i := range 1200 {
		many = append(many, fmt.Sprintf("movie-%d", i))
	}
	if got, err := s.LookupBadges(ctx, many); err != nil || len(got) != 2 {
		t.Errorf("1200 ids = %d titles, %v; want movie-1 and movie-3", len(got), err)
	}
	if n := s.FullReads(); n != 1 {
		t.Errorf("FullReads = %d, want only the List above", n)
	}

	entries, err := s.Entries(ctx)
	if err != nil || len(entries) != 3 || entries[0].ID != "movie-3" || entries[2] != (catalog.Entry{ID: "movie-1", Kind: "movie", TMDBID: 1, Title: "Kept"}) {
		t.Errorf("entries = %+v, %v; want newest first", entries, err)
	}
	if id, found, err := s.IMDbID(ctx, "movie-1"); id != "tt1" || !found || err != nil {
		t.Errorf("IMDbID(movie-1) = %q %v %v", id, found, err)
	}
	if _, found, err := s.IMDbID(ctx, "movie-404"); found || err != nil {
		t.Errorf("IMDbID of a title not in the library = %v %v", found, err)
	}
}
