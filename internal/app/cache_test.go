package app_test

import (
	"fmt"
	"sync/atomic"
	"testing"
	"time"

	"github.com/davepintodev/marquee/internal/aiostreamsfake"
	"github.com/davepintodev/marquee/internal/app"
	"github.com/davepintodev/marquee/internal/catalog"
	"github.com/davepintodev/marquee/internal/debridfake"
	"github.com/davepintodev/marquee/internal/subfitfake"
	"github.com/davepintodev/marquee/internal/tmdbfake"
	"github.com/davepintodev/marquee/internal/torboxfake"
)

// detailsHits counts TMDB's details reads of one title: the only read that
// asks for its external ids.
func detailsHits(tm *tmdbfake.Fake, path string) int {
	return tm.Appended(path, "external_ids")
}

func TestGrabbingAMovieRightAfterListingItAsksAIOStreamsAndTMDBOnce(t *testing.T) {
	parallelService(t)
	r := newSchedRig(t, false)
	url := r.cdn.Add("dune.mkv", debridfake.File{Data: debridfake.MKV(100 << 10)})
	r.aio.Answer("movie", duneID, results(listed{name: "Dune.2021.1080p.WEB-DL.mkv", size: 300 << 20, url: url}))

	cands, _ := r.releases("/api/titles/movie-438631/releases")
	r.mustCall("POST", "/api/titles/movie-438631/releases/"+cands[0]["id"].(string)+"/grab", "", 202)

	if n := len(r.aio.Searches()); n != 1 {
		t.Errorf("AIOStreams was searched %d times, want once for the list and the grab", n)
	}
	if n := detailsHits(r.tmdb, "/3/movie/438631"); n != 1 {
		t.Errorf("TMDB details read %d times, want once for the list, the grab and the add", n)
	}
	if v := r.getTitle("movie-438631"); v["inLibrary"] != true {
		t.Errorf("the grab adds the title: %v", v)
	}
}

func TestGrabbingAnEpisodeOfASeriesNotInTheLibraryReadsItsDetailsOnce(t *testing.T) {
	parallelService(t)
	r := newSchedRig(t, false)
	url := r.cdn.Add("ep.mkv", debridfake.File{Data: debridfake.MKV(53 << 20)})
	r.aio.Answer("series", "tvdb:403000:1:1", results(listed{name: "Dune.Prophecy.S01E01.1080p.WEB-DL.mkv", size: 53 << 20, url: url, season: 1, ep: 1}))

	cands, _ := r.releases("/api/titles/series-1408/releases?episode=s01e01")
	r.mustCall("POST", "/api/titles/series-1408/releases/"+cands[0]["id"].(string)+"/grab", `{"episode":"s01e01"}`, 202)

	if n := len(r.aio.Searches()); n != 1 {
		t.Errorf("AIOStreams was searched %d times, want 1", n)
	}
	if n := detailsHits(r.tmdb, "/3/tv/1408"); n != 1 {
		t.Errorf("TMDB details read %d times, want 1", n)
	}
	if n := r.tmdb.Hits("/3/tv/1408/season/1"); n != 1 {
		t.Errorf("season 1 read %d times, want 1", n)
	}
}

func TestReleasesAreSearchedAgainOnceTheyAreAFewMinutesOld(t *testing.T) {
	parallelService(t)
	r := newSchedRig(t, false)
	url := r.cdn.Add("dune.mkv", debridfake.File{Data: debridfake.MKV(100 << 10)})
	r.aio.Answer("movie", duneID, results(listed{name: "Dune.2021.1080p.WEB-DL.mkv", size: 300 << 20, url: url}))

	r.releases("/api/titles/movie-438631/releases")
	r.releases("/api/titles/movie-438631/releases")
	if n := len(r.aio.Searches()); n != 1 {
		t.Fatalf("two lists a moment apart searched %d times, want 1", n)
	}
	r.later(4 * time.Minute)
	r.releases("/api/titles/movie-438631/releases")
	if n := len(r.aio.Searches()); n != 2 {
		t.Errorf("a list four minutes on searched %d times in all, want 2", n)
	}
}

func TestAFailedReleaseSearchIsNotRemembered(t *testing.T) {
	parallelService(t)
	r := newSchedRig(t, false)
	r.aio.Fail(aiostreamsfake.Step{Status: 503})
	r.mustCall("GET", "/api/titles/movie-438631/releases", "", 502)
	r.aio.Heal()
	r.aio.Answer("movie", duneID, results(listed{name: "Dune.2021.1080p.WEB-DL.mkv", size: 300 << 20, url: "http://cdn.example.test/x"}))
	if cands, _ := r.releases("/api/titles/movie-438631/releases"); len(cands) != 1 {
		t.Errorf("after the outage the list = %v, want the release", cands)
	}
}

// startCounting starts the service on tm and keeps its catalog, to count how
// often a screen loads the whole library.
func startCounting(t *testing.T, tm *tmdbfake.Fake) (*realSvc, func() int64) {
	t.Helper()
	var store atomic.Pointer[catalog.Store]
	s := startReal(t, tm, func(o *app.Options) { o.OnCatalog = func(c *catalog.Store) { store.Store(c) } })
	return s, func() int64 { return store.Load().FullReads() }
}

func TestWarmSearchesAndTheWallAreServedFromMemory(t *testing.T) {
	parallelService(t)
	tm := newTMDB(t)
	tm.SetTrending(7)
	s, fullReads := startCounting(t, tm)

	s.mustCall("GET", "/api/wall", "", 200)
	s.mustCall("GET", "/api/explore", "", 200)
	s.mustCall("GET", "/api/wall", "", 200)
	if n := tm.Hits("/3/trending"); n != 1 {
		t.Errorf("trending asked %d times for two walls and Explore, want 1", n)
	}

	before := fullReads()
	s.mustCall("GET", "/api/search?q=dune", "", 200)
	s.mustCall("POST", "/api/titles", `{"kind":"movie","tmdbId":438631}`, 201)
	v := s.mustCall("GET", "/api/search?q=dune", "", 200)
	if n := tm.Hits("/3/search"); n != 1 {
		t.Errorf("TMDB searched %d times for two searches a moment apart, want 1", n)
	}
	var dune map[string]any
	for _, it := range v["results"].([]any) {
		if m := it.(map[string]any); m["id"] == "movie-438631" {
			dune = m
		}
	}
	if dune == nil || dune["inLibrary"] != true || dune["badge"] == nil {
		t.Errorf("a remembered search still shows what the library holds now: %v", dune)
	}
	if n := fullReads() - before; n != 0 {
		t.Errorf("search loaded the whole library %d times", n)
	}

	s.later(2 * time.Minute)
	s.mustCall("GET", "/api/search?q=dune", "", 200)
	if n := tm.Hits("/3/search"); n != 2 {
		t.Errorf("a search two minutes on asked TMDB %d times in all, want 2", n)
	}
}

func TestExploreDiscoverAboutAndPeopleDoNotLoadTheWholeLibrary(t *testing.T) {
	parallelService(t)
	tm := peopleTMDB(t)
	s, fullReads := startCounting(t, tm)
	s.mustCall("POST", "/api/titles", `{"kind":"movie","tmdbId":438631}`, 201)

	before := fullReads()
	s.mustCall("GET", "/api/explore", "", 200)
	s.mustCall("GET", "/api/discover?kind=movie", "", 200)
	about := s.mustCall("GET", "/api/titles/movie-438631/about", "", 200)
	person := s.mustCall("GET", "/api/people/30614", "", 200)
	if n := fullReads() - before; n != 0 {
		t.Errorf("Explore, Discover, About and a person loaded the whole library %d times", n)
	}
	if about["notInterested"] != false {
		t.Errorf("about = %v", about)
	}
	for _, c := range person["credits"].([]any) {
		if title := c.(map[string]any)["title"].(map[string]any); title["id"] == "movie-438631" && title["inLibrary"] != true {
			t.Errorf("a credit in the library says so: %v", title)
		}
	}
}

func TestAboutAsksOMDbAlongsideTMDBWhenTheIMDbIDIsKnown(t *testing.T) {
	parallelService(t)
	r := startAbout(t, aboutTMDB(t), true)
	r.mustCall("POST", "/api/titles", `{"kind":"movie","tmdbId":438631}`, 201)
	r.tmdb.Slow("/3/movie/438631", 1500*time.Millisecond)

	done := make(chan map[string]any, 1)
	go func() { done <- r.mustCall("GET", "/api/titles/movie-438631/about", "", 200) }()
	waitFor(t, "OMDb to be asked while TMDB is still answering", time.Second, func() bool { return r.omdb.Hits() == 1 })
	v := <-done
	if got := sources(v); len(got) != 3 {
		t.Errorf("ratings = %v, want TMDB, IMDb and Rotten Tomatoes", got)
	}
}

func TestWarmHealthReadsDoNotProbeAgain(t *testing.T) {
	parallelService(t)
	r := startHealth(t)
	r.mustCall("GET", "/api/health", "", 200)
	r.mustCall("GET", "/api/health", "", 200)
	if n := r.tmdb.Hits("/3/configuration"); n != 1 {
		t.Errorf("TMDB pinged %d times for two Health reads, want 1", n)
	}
	if n := r.tmdb.Hits("/3/trending"); n != 0 {
		t.Errorf("Health read trending %d times; it only needs to know the key works", n)
	}
	if n := r.aio.Manifests(); n != 1 {
		t.Errorf("AIOStreams pinged %d times, want 1", n)
	}
	r.later(healthTTL)
	r.mustCall("GET", "/api/health", "", 200)
	if n := r.tmdb.Hits("/3/configuration"); n != 2 {
		t.Errorf("TMDB pinged %d times in all once the probes went stale, want 2", n)
	}
}

func TestWarmSubtitleReadsDoNotAskSubfitAgain(t *testing.T) {
	parallelService(t)
	sf := newSubfit(t)
	sf.SetFile("movies", duneFile, subfitfake.File{State: "synced"})
	s := startSubtitles(t, sf)

	subtitleFiles(s, "movie-438631")
	if files := subtitleFiles(s, "movie-438631"); len(files) != 1 {
		t.Fatalf("files = %v", files)
	}
	if n := len(sf.StatusRequests()); n != 1 {
		t.Errorf("subfit asked %d times for two reads, want 1", n)
	}
	s.later(time.Minute)
	subtitleFiles(s, "movie-438631")
	if n := len(sf.StatusRequests()); n != 2 {
		t.Errorf("subfit asked %d times in all once the answer went stale, want 2", n)
	}
}

// A replacement of the same quality lands at the same path, byte for byte
// the same or not; subfit has a new file to tell about either way.
func TestASubtitleReadRightAfterAFileIsReplacedInPlaceAsksSubfitAgain(t *testing.T) {
	parallelService(t)
	sf := newSubfit(t)
	r, _ := setupWith(t, func(env map[string]string) { env["MARQUEE_SUBFIT_URL"] = sf.URL })
	data := debridfake.MKV(100 << 10)
	r.enqueue(movieJob(r.cdn.Add("first.mkv", debridfake.File{Data: data}), "first.mkv"))
	r.waitHistoryKind("imported", 1)
	path := r.row("movie-438631", 0, 0).path
	sf.SetFile("movies", path, subfitfake.File{State: "pending"})
	if files := subtitleFiles(r.realSvc, "movie-438631"); len(files) != 1 || files[0].(map[string]any)["state"] != "pending" {
		t.Fatalf("files = %v", files)
	}

	replaceJob(r, "again.mkv", debridfake.File{Data: data})
	r.waitHistoryKind("imported", 2)
	if got := r.row("movie-438631", 0, 0).path; got != path {
		t.Fatalf("the replacement landed at %q, want the same path %q", got, path)
	}
	sf.SetFile("movies", path, subfitfake.File{State: "synced"})
	if files := subtitleFiles(r.realSvc, "movie-438631"); len(files) != 1 || files[0].(map[string]any)["state"] != "synced" {
		t.Errorf("after the replacement the subtitles = %v, want subfit asked again", files)
	}
}

// A Health read still probing when TorBox is set up must not leave its
// probes, which never asked TorBox, for the reads after the save.
func TestHealthBegunBeforeASettingsSaveIsNotReusedAfterIt(t *testing.T) {
	parallelService(t)
	tb := torboxfake.New()
	t.Cleanup(tb.Close)
	r := newSetRig(t, nil, nil, func(o *app.Options) { o.TorBoxAPIBase = tb.APIBase() })
	r.tmdb.Script("/3/configuration", tmdbfake.Step{Delay: 500 * time.Millisecond})

	early := make(chan map[string]any, 1)
	go func() { early <- r.mustCall("GET", "/api/health", "", 200) }()
	waitFor(t, "Health to probe TMDB", 2*time.Second, func() bool { return r.tmdb.Hits("/3/configuration") >= 1 })
	r.save(fmt.Sprintf(`{"torbox_api_key":%q}`, torboxfake.Key), 200)
	<-early

	for _, c := range r.mustCall("GET", "/api/health", "", 200)["checks"].([]any) {
		if m := c.(map[string]any); m["id"] == "torbox" {
			if m["status"] != "ok" || m["name"] != "TorBox" {
				t.Errorf("TorBox check after the save = %v", m)
			}
			return
		}
	}
	t.Error("Health after the save has no TorBox check")
}
