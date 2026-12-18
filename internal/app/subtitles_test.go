package app_test

import (
	"strings"
	"testing"
	"time"

	"github.com/davepintodev/marquee/internal/aiostreamsfake"
	"github.com/davepintodev/marquee/internal/app"
	"github.com/davepintodev/marquee/internal/jellyfinfake"
	"github.com/davepintodev/marquee/internal/subfitfake"
)

func startSubtitles(t *testing.T, sf *subfitfake.Server) *realSvc {
	t.Helper()
	tm := identityTMDB(t)
	s, err := startAdoptWith(t, tm, func(e map[string]string) {
		library(t, []string{duneFile}, []string{houseS3E12, houseS4E1})(e)
		if sf != nil {
			e["MARQUEE_SUBFIT_URL"] = sf.URL
		}
	})
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func subtitleFiles(s *realSvc, id string) []any {
	s.t.Helper()
	return s.mustCall("GET", "/api/titles/"+id+"/subtitles", "", 200)["files"].([]any)
}

func TestAMoviesFileShowsWhatSubfitDidWithIt(t *testing.T) {
	parallelService(t)
	sf := newSubfit(t)
	sf.SetFile("movies", duneFile, subfitfake.File{State: "flagged", Reason: "no synced Spanish", ProcessedAt: "2026-11-30T05:00:00Z"})
	s := startSubtitles(t, sf)

	files := subtitleFiles(s, "movie-438631")
	if len(files) != 1 {
		t.Fatalf("files = %v", files)
	}
	f := files[0].(map[string]any)
	if f["state"] != "flagged" || f["reason"] != "no synced Spanish" || f["processedAt"] != "2026-11-30T05:00:00Z" {
		t.Errorf("file = %v", f)
	}
	if _, has := f["episode"]; has {
		t.Errorf("a movie's file names no episode: %v", f)
	}
	if got := sf.StatusRequests(); len(got) != 1 || len(got[0]) != 1 || got[0][0] != (subfitfake.FileRef{Library: "movies", Path: duneFile}) {
		t.Errorf("subfit was asked %v, want the movie's file by library and relative path", got)
	}
}

func TestASeriesIsAskedAboutInOneRequestAndASharedFileFansOutToItsEpisodes(t *testing.T) {
	parallelService(t)
	sf := newSubfit(t)
	sf.SetFile("series", houseS3E12, subfitfake.File{State: "synced"})
	sf.SetFile("series", houseS4E1, subfitfake.File{State: "pending", Reason: "retrying"})
	s := startSubtitles(t, sf)

	got := map[string]string{}
	for _, f := range subtitleFiles(s, "series-1622") {
		m := f.(map[string]any)
		got[m["episode"].(string)] = m["state"].(string)
	}
	want := map[string]string{"s03e01": "synced", "s03e02": "synced", "s04e01": "pending"}
	if len(got) != len(want) {
		t.Fatalf("episodes = %v, want %v", got, want)
	}
	for k, v := range want {
		if got[k] != v {
			t.Errorf("%s = %q, want %q (all: %v)", k, got[k], v, got)
		}
	}
	reqs := sf.StatusRequests()
	if len(reqs) != 1 || len(reqs[0]) != 2 {
		t.Errorf("subfit was asked %v, want one request naming the two files once each", reqs)
	}
}

func TestAFileSubfitDoesNotKnowIsLeftOut(t *testing.T) {
	parallelService(t)
	sf := newSubfit(t)
	s := startSubtitles(t, sf)
	if files := subtitleFiles(s, "movie-438631"); len(files) != 0 {
		t.Errorf("files = %v, want none", files)
	}
}

func TestWithoutASubfitURLThereAreNoSubtitlesAndNobodyIsAsked(t *testing.T) {
	parallelService(t)
	s := startSubtitles(t, nil)
	if files := subtitleFiles(s, "movie-438631"); len(files) != 0 {
		t.Errorf("files = %v, want none", files)
	}
}

func TestATitleNotInTheLibraryHasNoSubtitlesPage(t *testing.T) {
	parallelService(t)
	s := startSubtitles(t, newSubfit(t))
	if r := s.call("GET", "/api/titles/movie-1/subtitles", ""); r.status != 404 {
		t.Errorf("status %d, want 404", r.status)
	}
}

func TestATitleWithNoFilesAsksSubfitNothing(t *testing.T) {
	parallelService(t)
	sf := newSubfit(t)
	s := startSubtitles(t, sf)
	s.mustCall("POST", "/api/titles", `{"kind":"movie","tmdbId":329865}`, 201)
	if files := subtitleFiles(s, "movie-329865"); len(files) != 0 {
		t.Errorf("files = %v", files)
	}
	if n := len(sf.StatusRequests()); n != 0 {
		t.Errorf("subfit was asked %d times about a title with no file", n)
	}
}

func TestWhenSubfitIsDownTheTitleStillLoadsAndTheSubtitlesAreEmpty(t *testing.T) {
	parallelService(t)
	for name, down := range map[string]func(*subfitfake.Server){
		"closed":      func(sf *subfitfake.Server) { sf.Close() },
		"answers 500": func(sf *subfitfake.Server) { sf.FailStatus(500) },
		"answers 400": func(sf *subfitfake.Server) { sf.FailStatus(400) },
	} {
		t.Run(name, func(t *testing.T) {
			sf := subfitfake.New()
			t.Cleanup(sf.Close)
			sf.SetFile("movies", duneFile, subfitfake.File{State: "synced"})
			s := startSubtitles(t, sf)
			down(sf)

			start := time.Now()
			if files := subtitleFiles(s, "movie-438631"); len(files) != 0 {
				t.Errorf("files = %v, want none", files)
			}
			if time.Since(start) > 6*time.Second {
				t.Errorf("took %v", time.Since(start))
			}
			s.mustCall("GET", "/api/titles/movie-438631", "", 200)
			for _, secret := range []string{sf.URL, duneFile} {
				if strings.Contains(s.logs.String(), secret) {
					t.Errorf("the log holds %q:\n%s", secret, s.logs.String())
				}
			}
		})
	}
}

func startHealthWithSubfit(t *testing.T, sf *subfitfake.Server) *healthRig {
	t.Helper()
	aio := aiostreamsfake.New()
	t.Cleanup(aio.Close)
	jf := jellyfinfake.New()
	t.Cleanup(jf.Close)
	s := startRealWith(t, newTMDB(t), aio.ManifestURL(), func(env map[string]string) {
		env["MARQUEE_JELLYFIN_URL"] = jf.URL
		env["MARQUEE_JELLYFIN_KEY"] = jellyfinfake.Key
		if sf != nil {
			env["MARQUEE_SUBFIT_URL"] = sf.URL
		}
	}, func(o *app.Options) { o.HealthTimeout = time.Second })
	return &healthRig{realSvc: s, aio: aio, jf: jf}
}

func TestHealthHasASubfitStopThatIsOkWhenSubfitAnswersOk(t *testing.T) {
	parallelService(t)
	r := startHealthWithSubfit(t, newSubfit(t))
	r.wantCheck("subfit", "ok", "healthy")
	if got := r.health()["status"]; got != "ok" {
		t.Errorf("status = %v", got)
	}
}

func TestHealthHasNoSubfitStopWithoutASubfitURL(t *testing.T) {
	parallelService(t)
	r := startHealthWithSubfit(t, nil)
	for _, c := range r.health()["checks"].([]any) {
		if c.(map[string]any)["id"] == "subfit" {
			t.Errorf("subfit is not set up, yet Health lists it: %v", c)
		}
	}
}

func TestHealthRepeatsTheProblemsSubfitReports(t *testing.T) {
	parallelService(t)
	sf := newSubfit(t)
	r := startHealthWithSubfit(t, sf)
	sf.Unhealthy("state directory is not writable: read-only file system", "media directory is not writable", "a third", "a fourth")
	r.wantCheck("subfit", "warning", "state directory is not writable: read-only file system; media directory is not writable; a third")
	if c := r.check("subfit"); strings.Contains(c["message"].(string), "a fourth") {
		t.Errorf("only the first three problems are shown: %v", c)
	}
	if got := r.health()["status"]; got != "warning" {
		t.Errorf("status = %v, want warning: subfit does not stop downloads", got)
	}
}

func TestHealthNamesSubfitBeingUnreachableOrFailing(t *testing.T) {
	parallelService(t)
	sf := newSubfit(t)
	r := startHealthWithSubfit(t, sf)
	sf.FailHealth(500)
	r.wantCheck("subfit", "warning", "answered with an error (HTTP 500)")
	sf.FailHealth(0)
	sf.Delay(3 * time.Second)
	r.wantCheck("subfit", "warning", "did not answer in time")
	sf.Delay(0)
	sf.Close()
	r.wantCheck("subfit", "warning", "not reachable")
	if body := string(r.call("GET", "/api/health", "").body); strings.Contains(body, sf.URL) {
		t.Errorf("Health repeats the subfit address:\n%s", body)
	}
}
