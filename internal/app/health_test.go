package app_test

import (
	"os"
	"strings"
	"testing"
	"time"

	"github.com/davepintodev/marquee/internal/aiostreamsfake"
	"github.com/davepintodev/marquee/internal/app"
	"github.com/davepintodev/marquee/internal/jellyfinfake"
	"github.com/davepintodev/marquee/internal/tmdbfake"
)

type healthRig struct {
	*realSvc
	aio *aiostreamsfake.Fake
	jf  *jellyfinfake.Server
}

// startHealth starts the service with every outside dependency a fake and
// healthy; a test then breaks one.
func startHealth(t *testing.T, opts ...svcOpt) *healthRig {
	t.Helper()
	aio := aiostreamsfake.New()
	t.Cleanup(aio.Close)
	jf := jellyfinfake.New()
	t.Cleanup(jf.Close)
	s := startRealWith(t, newTMDB(t), aio.ManifestURL(), func(env map[string]string) {
		env["MARQUEE_JELLYFIN_URL"] = jf.URL
		env["MARQUEE_JELLYFIN_KEY"] = jellyfinfake.Key
	}, append([]svcOpt{func(o *app.Options) { o.HealthTimeout = time.Second }}, opts...)...)
	return &healthRig{realSvc: s, aio: aio, jf: jf}
}

// health reads Health as a test that changed a fake between two reads
// needs it: after the probes it remembers have gone stale.
func (r *healthRig) health() map[string]any {
	r.later(healthTTL)
	return r.mustCall("GET", "/api/health", "", 200)
}

// healthTTL is well past the few seconds Health keeps what its probes
// found, so a later read probes again whatever that span is tuned to.
const healthTTL = time.Minute

func (r *healthRig) check(id string) map[string]any {
	r.t.Helper()
	h := r.health()
	for _, c := range h["checks"].([]any) {
		if m := c.(map[string]any); m["id"] == id {
			return m
		}
	}
	r.t.Fatalf("health lists no %q check: %v", id, h["checks"])
	return nil
}

func (r *healthRig) wantCheck(id, status, words string) {
	r.t.Helper()
	c := r.check(id)
	if c["status"] != status || !strings.Contains(strings.ToLower(c["message"].(string)), strings.ToLower(words)) {
		r.t.Errorf("%s check = %v, want status %s and a message saying %q", id, c, status, words)
	}
}

// noSecretsOnHealth reads Health in its current state and checks that nothing
// the owner configured appears in it or in the logs.
func (r *healthRig) noSecretsOnHealth(when string) {
	r.t.Helper()
	body := string(r.call("GET", "/api/health", "").body)
	for _, secret := range []string{"SECRET123", "PASS789", aiostreamsfake.User, aiostreamsfake.Password, r.aio.Host(), tmdbfake.Key, jellyfinfake.Key, "SECRETabc"} {
		if strings.Contains(body, secret) || strings.Contains(r.logs.String(), secret) {
			r.t.Errorf("%s: %q leaks into Health or the logs:\n%s", when, secret, body)
		}
	}
	// The Jellyfin address is a plain setting, not a secret, but Health has no need to repeat it.
	if strings.Contains(body, r.jf.URL) {
		r.t.Errorf("%s: Health repeats the Jellyfin address:\n%s", when, body)
	}
}

func TestHealthIsOkWhenEveryDependencyIsFine(t *testing.T) {
	parallelService(t)
	r := startHealth(t)
	h := r.health()
	if h["status"] != "ok" {
		t.Fatalf("health = %v", h)
	}
	for _, id := range []string{"aiostreams", "tmdb", "library_paths", "temp_path", "jellyfin"} {
		if c := r.check(id); c["status"] != "ok" {
			t.Errorf("%s = %v", id, c)
		}
	}
	r.noSecretsOnHealth("healthy")
}

func TestHealthNamesAnAIOStreamsOutageBadCredentialsAndRateLimiting(t *testing.T) {
	parallelService(t)
	r := startHealth(t)

	r.aio.Fail(aiostreamsfake.Step{Status: 503})
	r.wantCheck("aiostreams", "error", "not answering")
	r.noSecretsOnHealth("AIOStreams down")

	r.aio.Fail(aiostreamsfake.Step{Status: 401})
	r.wantCheck("aiostreams", "error", "did not accept")
	r.noSecretsOnHealth("AIOStreams refusing")

	r.aio.Fail(aiostreamsfake.Step{Status: 429})
	r.wantCheck("aiostreams", "warning", "rate-limiting")

	r.aio.Fail(aiostreamsfake.Step{Hang: true})
	r.wantCheck("aiostreams", "error", "in time")

	r.aio.Heal()
	r.wantCheck("aiostreams", "ok", "reachable")
	if got := r.health()["status"]; got != "ok" {
		t.Errorf("status after healing = %v", got)
	}
}

// A cold AIOStreams can take longer than Health's timeout to search, so
// Health must reach it without searching.
func TestHealthReachesAIOStreamsWithoutSearching(t *testing.T) {
	parallelService(t)
	r := startHealth(t)
	slow := make(chan struct{})
	t.Cleanup(func() { close(slow) })
	r.aio.Before(func(aiostreamsfake.Search) { <-slow })
	r.wantCheck("aiostreams", "ok", "reachable")
	if s := r.aio.Searches(); len(s) != 0 {
		t.Errorf("Health searched AIOStreams: %v", s)
	}
	if r.aio.Manifests() == 0 {
		t.Error("Health never asked AIOStreams for the manifest")
	}
}

func TestHealthNamesAnAIOStreamsManifestWithTheWrongPassword(t *testing.T) {
	parallelService(t)
	aio := aiostreamsfake.New()
	defer aio.Close()
	manifest := strings.Replace(aio.ManifestURL(), aiostreamsfake.Password, "not-the-password", 1)
	r := &healthRig{realSvc: startRealAIO(t, newTMDB(t), manifest), aio: aio, jf: jellyfinfake.New()}
	defer r.jf.Close()
	r.wantCheck("aiostreams", "error", "did not accept")
	if h := r.health(); h["status"] != "error" {
		t.Errorf("one failing check must make the whole status an error: %v", h)
	}
	for _, s := range []string{"not-the-password", aiostreamsfake.Password} {
		if strings.Contains(string(r.call("GET", "/api/health", "").body), s) || strings.Contains(r.logs.String(), s) {
			t.Errorf("%q leaks", s)
		}
	}
}

func TestHealthNamesATMDBKeyThatIsRefusedAndATMDBOutage(t *testing.T) {
	parallelService(t)
	r := startHealth(t)

	r.tmdb.Down("", 401)
	r.wantCheck("tmdb", "error", "did not accept")
	r.noSecretsOnHealth("TMDB refusing the key")

	r.tmdb.Heal()
	r.tmdb.Down("", 503)
	r.wantCheck("tmdb", "error", "not answering")

	r.tmdb.Heal()
	r.wantCheck("tmdb", "ok", "accepted")
}

func TestHealthNamesALibraryFolderThatIsGoneOrCannotBeWritten(t *testing.T) {
	parallelService(t)
	r := startHealth(t)
	movies, series := r.env["MARQUEE_MOVIES_PATH"], r.env["MARQUEE_SERIES_PATH"]

	if os.Geteuid() != 0 {
		// A read-only library is read, not written, so Health must not need to create a file to know.
		if err := os.Chmod(series, 0o500); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = os.Chmod(series, 0o750) })
		r.wantCheck("library_paths", "error", "cannot write")
		if c := r.check("library_paths"); !strings.Contains(c["message"].(string), "series") || strings.Contains(c["message"].(string), "movies") {
			t.Errorf("the message must name the series folder only: %v", c)
		}
		if got := tree(t, series); len(got) != 0 {
			t.Errorf("Health wrote into the library: %v", got)
		}
		_ = os.Chmod(series, 0o750)
	}

	if err := os.RemoveAll(movies); err != nil {
		t.Fatal(err)
	}
	r.wantCheck("library_paths", "error", "movies folder")
	if got := r.health()["status"]; got != "error" {
		t.Errorf("status = %v", got)
	}
	r.noSecretsOnHealth("movies folder gone")

	if err := os.Mkdir(movies, 0o750); err != nil {
		t.Fatal(err)
	}
	r.wantCheck("library_paths", "ok", "readable and writable")
}

func TestHealthNamesATempFolderThatIsGoneOrCannotBeWritten(t *testing.T) {
	parallelService(t)
	r := startHealth(t)
	temp := r.env["MARQUEE_TEMP_PATH"]
	r.wantCheck("temp_path", "ok", "same drive")

	if os.Geteuid() != 0 {
		if err := os.Chmod(temp, 0o500); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = os.Chmod(temp, 0o750) })
		r.wantCheck("temp_path", "error", "cannot write")
		_ = os.Chmod(temp, 0o750)
	}

	if err := os.RemoveAll(temp); err != nil {
		t.Fatal(err)
	}
	r.wantCheck("temp_path", "error", "does not exist")
	if _, err := os.Stat(temp); err == nil {
		t.Error("Health must not create the temp folder")
	}
}

func TestHealthNamesJellyfinBeingUnreachable(t *testing.T) {
	parallelService(t)
	r := startHealth(t)
	r.wantCheck("jellyfin", "ok", "reachable")
	r.jf.Close()
	r.wantCheck("jellyfin", "error", "Cannot reach")
	if got := r.health()["status"]; got != "error" {
		t.Errorf("status = %v", got)
	}
	r.noSecretsOnHealth("Jellyfin down")
}

func TestHealthHasNoJellyfinCheckWhenJellyfinIsNotConfigured(t *testing.T) {
	parallelService(t)
	aio := aiostreamsfake.New()
	defer aio.Close()
	s := startRealAIO(t, newTMDB(t), aio.ManifestURL())
	for _, c := range s.mustCall("GET", "/api/health", "", 200)["checks"].([]any) {
		if c.(map[string]any)["id"] == "jellyfin" {
			t.Errorf("Jellyfin is optional and not set up, yet Health lists it: %v", c)
		}
	}
}

func TestHealthSaysWhenDryRunIsOn(t *testing.T) {
	parallelService(t)
	aio := aiostreamsfake.New()
	defer aio.Close()
	s := startRealWith(t, newTMDB(t), aio.ManifestURL(), func(env map[string]string) { env["MARQUEE_DRY_RUN"] = "true" })
	r := &healthRig{realSvc: s, aio: aio, jf: jellyfinfake.New()}
	defer r.jf.Close()
	r.wantCheck("dry_run", "warning", "nothing downloads")
	if h := r.health(); h["status"] != "warning" || h["dryRun"] != true {
		t.Errorf("health = %v", h)
	}
}

type tally struct{ monitored, onDisk, total float64 }

func libraryTotals(t *testing.T, s *realSvc) (movies, episodes tally) {
	t.Helper()
	totals, ok := s.mustCall("GET", "/api/health", "", 200)["libraryTotals"].(map[string]any)
	if !ok {
		t.Fatal("health carries no libraryTotals")
	}
	read := func(kind string) tally {
		m, ok := totals[kind].(map[string]any)
		if !ok {
			t.Fatalf("libraryTotals.%s = %v, want {monitored, onDisk, total}", kind, totals[kind])
		}
		return tally{m["monitored"].(float64), m["onDisk"].(float64), m["total"].(float64)}
	}
	return read("movies"), read("episodes")
}

func TestHealthCountsOnlyMonitoredAndOnDiskLibraryItems(t *testing.T) {
	parallelService(t)
	tm := tmdbfake.New()
	t.Cleanup(tm.Close)
	tm.Add(tmdbfake.Title{Kind: "movie", ID: 438631, Name: "Dune", Date: "2021-09-15", Overview: "Paul Atreides."})
	tm.Add(tmdbfake.Title{Kind: "movie", ID: 329865, Name: "Arrival", Date: "2016-11-10", Overview: "Linguist."})
	tm.Add(tmdbfake.Title{Kind: "series", ID: 1622, Name: "House", Date: "2004-11-16", Overview: "Diagnostics.",
		Seasons: []tmdbfake.Season{
			season(0, "2004-01-01"),
			season(1, "2004-11-16", "2004-11-23", "2004-11-30"),
			season(2, "2005-09-13", "2005-09-20", "2005-09-27"),
			season(3, "2006-09-05", "2006-09-12", "2006-09-19"),
		}})
	s, err := startAdopt(t, tm, library(t,
		[]string{"Dune (2021)/Dune (2021) [Bluray-1080p].mkv"},
		[]string{
			"House/Season 02/House - S02E01 - Episode 1 [Bluray-1080p].mkv",
			"House/Season 02/House - S02E02 - Episode 2 [Bluray-1080p].mkv",
		}))
	if err != nil {
		t.Fatal(err)
	}
	m, e := libraryTotals(t, s)
	if m != (tally{1, 1, 1}) {
		t.Errorf("movies = %+v, want 1 monitored and 1 on disk", m)
	}
	if e != (tally{3, 2, 3}) {
		t.Errorf("episodes = %+v, want 3 monitored and 2 on disk: unmonitored seasons 1 and 3 and the special are not library", e)
	}

	s.mustCall("POST", "/api/titles", `{"kind":"movie","tmdbId":329865}`, 201)
	if m, _ := libraryTotals(t, s); m != (tally{2, 1, 2}) {
		t.Errorf("a wanted movie with no file counts as monitored only: %+v", m)
	}
	s.mustCall("PATCH", "/api/titles/movie-329865", `{"monitored":false}`, 200)
	if m, _ := libraryTotals(t, s); m != (tally{1, 1, 1}) {
		t.Errorf("an unmonitored movie with no file is not library: %+v", m)
	}
}

// tallyTotal is a tally that also reads the contract's total: items monitored or on disk.
func TestHealthTotalCountsAnUnmonitoredMovieThatKeepsItsFile(t *testing.T) {
	parallelService(t)
	tm := tmdbfake.New()
	t.Cleanup(tm.Close)
	tm.Add(tmdbfake.Title{Kind: "movie", ID: 438631, Name: "Dune", Date: "2021-09-15", Overview: "Paul Atreides."})
	tm.Add(tmdbfake.Title{Kind: "movie", ID: 329865, Name: "Arrival", Date: "2016-11-10", Overview: "Linguist."})
	s, err := startAdopt(t, tm, library(t, []string{"Dune (2021)/Dune (2021) [Bluray-1080p].mkv"}, nil))
	if err != nil {
		t.Fatal(err)
	}
	s.mustCall("POST", "/api/titles", `{"kind":"movie","tmdbId":329865}`, 201)
	s.mustCall("PATCH", "/api/titles/movie-438631", `{"monitored":false}`, 200)

	if got, _ := libraryTotals(t, s); got != (tally{1, 1, 2}) {
		t.Errorf("movies = %+v, want monitored 1, onDisk 1, total 2: unmonitoring Dune keeps its file, so it is still library", got)
	}
}

func TestHealthCountsTheLibraryMoviesAndEpisodesAcrossSeries(t *testing.T) {
	parallelService(t)
	tm := newTMDB(t)
	tm.Add(tmdbfake.Title{Kind: "series", ID: 2000, Name: "Second Show", Date: "2020-01-01", Overview: "More.", IMDb: "tt2000000",
		Seasons: []tmdbfake.Season{
			{Number: 1, Episodes: []tmdbfake.Episode{{Number: 1, Name: "One", AirDate: "2020-01-01"}, {Number: 2, Name: "Two", AirDate: "2020-01-08"}}},
			{Number: 2, Episodes: []tmdbfake.Episode{{Number: 1, Name: "Three", AirDate: "2021-01-01"}}},
		}})
	s := startReal(t, tm)

	if m, e := libraryTotals(t, s); m != (tally{}) || e != (tally{}) {
		t.Errorf("an empty library counts %+v movies and %+v episodes, want none", m, e)
	}

	s.mustCall("POST", "/api/titles", `{"kind":"movie","tmdbId":438631}`, 201)
	s.mustCall("POST", "/api/titles", `{"kind":"movie","tmdbId":7}`, 201)
	s.mustCall("POST", "/api/titles", `{"kind":"series","tmdbId":1408}`, 201)
	s.mustCall("POST", "/api/titles", `{"kind":"series","tmdbId":2000}`, 201)

	if m, e := libraryTotals(t, s); m != (tally{2, 0, 2}) || e != (tally{6, 0, 6}) {
		t.Errorf("library counts %+v movies and %+v episodes, want 2 and 6 monitored, none on disk (3 dated episodes in each series)", m, e)
	}

	s.mustCall("DELETE", "/api/titles/movie-7", "", 204)
	s.mustCall("DELETE", "/api/titles/series-1408", "", 204)
	if m, e := libraryTotals(t, s); m != (tally{1, 0, 1}) || e != (tally{3, 0, 3}) {
		t.Errorf("after removals the library counts %+v movies and %+v episodes, want 1 and 3 monitored", m, e)
	}
}
