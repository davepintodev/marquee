package app_test

import (
	"strings"
	"testing"
	"time"

	"github.com/davepintodev/marquee/internal/tmdbfake"
)

const goslingID = 30614

// peopleTMDB is aboutTMDB plus an actor whose credits test every rule of the filmography.
func peopleTMDB(t *testing.T) *tmdbfake.Fake {
	t.Helper()
	f := aboutTMDB(t)
	movie := func(id int, name string, score float64, votes int) {
		f.Add(tmdbfake.Title{Kind: "movie", ID: id, Name: name, Date: "2015-05-05", Poster: "/p.jpg", Backdrop: "/b.jpg", Score: score, Votes: votes})
	}
	movie(500, "Well Liked", 7.9, 9000)
	movie(501, "Best Of All", 8.4, 20000)
	movie(502, "Few Voted", 9.6, 12)
	movie(503, "Barely Seen", 6.0, 40)
	movie(504, "No Poster", 8.0, 5000)
	f.Replace(tmdbfake.Title{Kind: "movie", ID: 504, Name: "No Poster", Date: "2015-05-05", Score: 8.0, Votes: 5000})
	f.Add(tmdbfake.Title{Kind: "series", ID: 600, Name: "Late Night Talk", Date: "1990-01-01", Poster: "/p.jpg", Score: 9.0, Votes: 3000})
	f.Add(tmdbfake.Title{Kind: "series", ID: 601, Name: "A Fine Series", Date: "2019-01-01", Poster: "/p.jpg", Score: 8.1, Votes: 1500})
	f.Add(tmdbfake.Title{Kind: "series", ID: 602, Name: "One Episode", Date: "2019-01-01", Poster: "/p.jpg", Score: 9.1, Votes: 1500})
	f.Add(tmdbfake.Title{Kind: "series", ID: 603, Name: "Two Parts", Date: "2019-01-01", Poster: "/p.jpg", Score: 7.0, Votes: 1500})
	f.Add(tmdbfake.Title{Kind: "movie", ID: 506, Name: "Archive", Date: "2019-01-01", Poster: "/p.jpg", Score: 9.1, Votes: 1500})
	f.Add(tmdbfake.Title{Kind: "movie", ID: 505, Name: "Making Of", Date: "2016-01-01", Poster: "/p.jpg", Score: 8.8, Votes: 900})
	f.AddPerson(tmdbfake.PersonDetails{
		ID: goslingID, Name: "Ryan Gosling", Biography: "A Canadian actor.", Profile: "/ryan.jpg",
		Department: "Acting", Birthday: "1980-11-12", Place: "London, Ontario, Canada",
		Credits: []tmdbfake.PersonCredit{
			{Kind: "movie", ID: 500, Character: "Lead"},
			{Kind: "movie", ID: 501, Character: "K"},
			{Kind: "movie", ID: 502, Character: "Cameo"},
			{Kind: "movie", ID: 503, Character: ""},
			{Kind: "movie", ID: 504, Character: "Hidden"},
			{Kind: "series", ID: 600, Character: "Guest", Genres: []int{10767}},
			{Kind: "series", ID: 601, Character: "Detective", Episodes: 24},
			{Kind: "series", ID: 602, Character: "Guest Star", Episodes: 1},
			{Kind: "series", ID: 603, Character: "Young Rummy", Episodes: 1},
			{Kind: "series", ID: 603, Character: "Rummy", Episodes: 1},
			{Kind: "movie", ID: 506, Character: "Nick (archive footage)"},
			{Kind: "movie", ID: 505, Character: "Himself"},
			{Kind: "movie", ID: 438631, Character: "Uncredited"},
			{Kind: "movie", ID: 500, Character: "Second Role"},
		},
	})
	return f
}

func creditIDs(v map[string]any) []string {
	var ids []string
	for _, c := range v["credits"].([]any) {
		ids = append(ids, c.(map[string]any)["title"].(map[string]any)["id"].(string))
	}
	return ids
}

func TestAPersonListsTheirBestRatedWorkFirst(t *testing.T) {
	parallelService(t)
	r := startAbout(t, peopleTMDB(t), false)
	v := r.mustCall("GET", "/api/people/30614", "", 200)

	if v["name"] != "Ryan Gosling" || v["biography"] != "A Canadian actor." || v["knownFor"] != "Acting" ||
		v["birthday"] != "1980-11-12" || v["placeOfBirth"] != "London, Ontario, Canada" || v["profilePath"] != "/api/people/30614/image" {
		t.Errorf("facts: %v", v)
	}
	if _, ok := v["deathday"]; ok {
		t.Errorf("no deathday for the living: %v", v["deathday"])
	}
	// Scored by at least 100 voters, best first; then the thinly voted, most votes first. No poster, a talk show, an
	// appearance as himself, a guest spot of one episode, archive footage and a repeat are left out; a series listed once
	// per character counts all its episodes.
	want := "movie-501,series-601,movie-500,movie-438631,series-603,movie-503,movie-502"
	if got := strings.Join(creditIDs(v), ","); got != want {
		t.Errorf("credits = %s, want %s", got, want)
	}
	first := v["credits"].([]any)[0].(map[string]any)
	if first["character"] != "K" || first["score"] != 8.4 {
		t.Errorf("first credit: %v", first)
	}
	last := v["credits"].([]any)[6].(map[string]any)
	if _, ok := last["score"]; ok {
		t.Errorf("a score of 12 voters is not shown: %v", last)
	}
	if got := v["credits"].([]any)[2].(map[string]any)["character"]; got != "Lead" {
		t.Errorf("a repeat keeps the first character: %v", got)
	}
}

func TestAPersonsFilmographyMarksTheTitlesInTheLibrary(t *testing.T) {
	parallelService(t)
	r := startAbout(t, peopleTMDB(t), false)
	r.mustCall("POST", "/api/titles", `{"kind":"movie","tmdbId":438631}`, 201)
	v := r.mustCall("GET", "/api/people/30614", "", 200)
	for _, c := range v["credits"].([]any) {
		title := c.(map[string]any)["title"].(map[string]any)
		owned := title["id"] == "movie-438631"
		if title["inLibrary"] != owned || (title["badge"] != nil) != owned {
			t.Errorf("%v: inLibrary %v badge %v", title["id"], title["inLibrary"], title["badge"])
		}
	}
}

func TestAPersonsPhotoIsServedOnceTheirPageWasRead(t *testing.T) {
	parallelService(t)
	tm := peopleTMDB(t)
	r := startAbout(t, tm, false)
	r.mustCall("GET", "/api/people/30614", "", 200)
	got := r.call("GET", "/api/people/30614/image", "")
	if got.status != 200 || string(got.body) != string(tmdbfake.ImageBytes("/ryan.jpg")) {
		t.Errorf("photo: %d", got.status)
	}
	if got := r.call("GET", "/api/images/poster/movie-501", ""); got.status != 200 {
		t.Errorf("a credit's poster: %d", got.status)
	}
}

func TestAPersonsPhotoCanBeAskedForInAnotherTMDBSize(t *testing.T) {
	parallelService(t)
	tm := peopleTMDB(t)
	r := startAbout(t, tm, false)
	r.mustCall("GET", "/api/people/30614", "", 200)
	got := r.call("GET", "/api/people/30614/image?w=h632", "")
	if got.status != 200 || tm.Hits("/t/p/h632/ryan.jpg") != 1 {
		t.Errorf("h632 photo: %d, TMDB fetches %d", got.status, tm.Hits("/t/p/h632/ryan.jpg"))
	}
	if cc := got.header.Get("Cache-Control"); cc != "public, max-age=31536000, immutable" || got.header.Get("ETag") == "" {
		t.Errorf("caching headers: %q %q", cc, got.header.Get("ETag"))
	}
	if got := r.bad("GET", "/api/people/30614/image?w=w500", ""); got.status != 400 {
		t.Errorf("a size TMDB has no photo in: %d", got.status)
	}
}

func TestAPersonIsCachedForADayAndServedStaleWhenTMDBFails(t *testing.T) {
	parallelService(t)
	tm := peopleTMDB(t)
	r := startAbout(t, tm, false)
	first := r.mustCall("GET", "/api/people/30614", "", 200)
	if tm.Hits("/3/person/30614") != 1 {
		t.Fatalf("one fetch: %d", tm.Hits("/3/person/30614"))
	}
	r.now.Store(today.Add(23 * time.Hour).UnixNano())
	r.mustCall("GET", "/api/people/30614", "", 200)
	if n := tm.Hits("/3/person/30614"); n != 1 {
		t.Errorf("a fresh copy is served from the cache: %d fetches", n)
	}
	r.now.Store(today.Add(48 * time.Hour).UnixNano())
	tm.Down("/3/person/30614", 500)
	again := r.mustCall("GET", "/api/people/30614", "", 200)
	if strings.Join(creditIDs(first), ",") != strings.Join(creditIDs(again), ",") {
		t.Errorf("the stale copy is better than an error: %v", again)
	}
}

func TestAPersonAnswersTMDBsFailuresInTheContractsShape(t *testing.T) {
	parallelService(t)
	for _, tc := range []struct {
		name   string
		break_ func(*tmdbfake.Fake)
		id     string
		want   int
	}{
		{"no such person", func(*tmdbfake.Fake) {}, "424242", 404},
		{"down", func(f *tmdbfake.Fake) { f.Down("/3/person/", 500) }, "30614", 502},
		{"rate limited", func(f *tmdbfake.Fake) { f.Down("/3/person/", 429) }, "30614", 503},
		{"refused key", func(f *tmdbfake.Fake) { f.Down("/3/person/", 401) }, "30614", 502},
	} {
		t.Run(tc.name, func(t *testing.T) {
			tm := peopleTMDB(t)
			tc.break_(tm)
			r := startAbout(t, tm, false)
			got := r.call("GET", "/api/people/"+tc.id, "")
			if got.status != tc.want || got.json(t)["error"] == "" {
				t.Errorf("%d %s, want %d", got.status, got.body, tc.want)
			}
		})
	}
	r := startAbout(t, peopleTMDB(t), false)
	for _, p := range []string{"/api/people/abc", "/api/people/0"} {
		if got := r.bad("GET", p, ""); got.status != 404 {
			t.Errorf("%s: %d", p, got.status)
		}
	}
}
