package app_test

import (
	"testing"

	"github.com/davepintodev/marquee/internal/debridfake"
)

const (
	topRelease   = "Dune.2021.1080p.WEB-DL-TOP.mkv"
	otherRelease = "Dune.2021.1080p.WEB-DL-OTHER.mkv"
)

func twoDuneReleases(t *testing.T) *schedRig {
	t.Helper()
	r := newSchedRig(t, false)
	url := r.cdn.Add("dune.mkv", debridfake.File{Data: debridfake.MKV(300 << 20)})
	r.aio.Answer("movie", duneID, results(
		listed{name: topRelease, size: 300 << 20, url: url},
		listed{name: otherRelease, size: 300 << 20, url: url},
	))
	return r
}

func (r *schedRig) grabNamed(name string) {
	r.t.Helper()
	cands, dropped := r.releases("/api/titles/movie-438631/releases")
	for _, c := range append(cands, dropped...) {
		if c["name"] == name {
			r.mustCall("POST", "/api/titles/movie-438631/releases/"+c["id"].(string)+"/grab", "", 202)
			return
		}
	}
	r.t.Fatalf("no release %s in %v and %v", name, cands, dropped)
}

func (r *schedRig) duneFile(release string) map[string]any {
	r.t.Helper()
	f, ok := r.getTitle("movie-438631")["file"].(map[string]any)
	if !ok || f["release"] != release {
		r.t.Fatalf("the file should come from %s: %v", release, f)
	}
	return f
}

func TestAFileTheSchedulerChoseIsMarqueesPick(t *testing.T) {
	r := twoDuneReleases(t)
	r.addMovie()
	r.step()
	r.waitEntries("imported", 1)
	if f := r.duneFile(topRelease); f["pick"] != true {
		t.Errorf("pick: %v", f)
	}
}

func TestAReleaseTheOwnerGrabbedFromTheTopOfTheListIsMarqueesPick(t *testing.T) {
	r := twoDuneReleases(t)
	r.grabNamed(topRelease)
	r.waitEntries("imported", 1)
	if f := r.duneFile(topRelease); f["pick"] != true {
		t.Errorf("pick: %v", f)
	}
}

func TestAReleaseTheOwnerGrabbedFromFurtherDownIsNotMarqueesPick(t *testing.T) {
	r := twoDuneReleases(t)
	r.grabNamed(otherRelease)
	r.waitEntries("imported", 1)
	if f := r.duneFile(otherRelease); f["pick"] != nil {
		t.Errorf("pick: %v", f)
	}
}

// The grab searches again with the blocklist ignored, so the blocklisted release ranks first there but not in the list.
func TestTheTopOfTheListIsStillThePickWhenABetterReleaseIsBlocklisted(t *testing.T) {
	r := twoDuneReleases(t)
	r.grabNamed(topRelease)
	r.waitEntries("imported", 1)
	r.mustCall("POST", "/api/titles/movie-438631/wrong-file", `{"reSearch":false}`, 200)
	r.grabNamed(otherRelease)
	r.waitEntries("imported", 2)
	if f := r.duneFile(otherRelease); f["pick"] != true {
		t.Errorf("pick: %v", f)
	}
}

func TestABlocklistedReleaseGrabbedAnywayIsNotMarqueesPick(t *testing.T) {
	r := twoDuneReleases(t)
	r.grabNamed(topRelease)
	r.waitEntries("imported", 1)
	r.mustCall("POST", "/api/titles/movie-438631/wrong-file", `{"reSearch":false}`, 200)
	r.grabNamed(topRelease)
	r.waitEntries("imported", 2)
	if f := r.duneFile(topRelease); f["pick"] != nil {
		t.Errorf("pick: %v", f)
	}
}

func TestEveryEpisodeOfADownloadedFileShowsIt(t *testing.T) {
	r, _ := setup(t)
	data := debridfake.MKV(200 << 10)
	pairJob(r, data)
	r.waitHistoryKind("imported", 1)

	title := r.mustCall("GET", "/api/titles/series-1408", "", 200)
	for _, id := range []string{"s01e01", "s01e02"} {
		f, ok := episodeOf(t, title, id)["file"].(map[string]any)
		if !ok {
			t.Fatalf("%s has no file", id)
		}
		if f["name"] != "Dune - Prophecy - S01E01-E02 - Aired One + Aired Today [WEBDL-1080p].mkv" || f["sizeBytes"] != float64(len(data)) {
			t.Errorf("%s name and size: %v", id, f)
		}
		if f["release"] != "Dune.Prophecy.S01E01.1080p.WEB-DL" || f["quality"] != "WEB-DL" || f["resolution"] != "1080p" || f["importedAt"] == nil || f["tags"] != nil || f["pick"] != nil {
			t.Errorf("%s what the download knew: %v", id, f)
		}
	}
	if f, ok := episodeOf(t, title, "s01e03")["file"]; ok {
		t.Errorf("s01e03 has no file: %v", f)
	}
}

func TestAnAdoptedEpisodeShowsOnlyWhatTheLibraryKnows(t *testing.T) {
	r := newSchedRig(t, false)
	r.mustCall("POST", "/api/titles", seriesBody, 201)
	lay(t, r.env["MARQUEE_SERIES_PATH"], prophecyE1)
	r.rescan("/api/titles/series-1408/rescan")

	title := r.getTitle("series-1408")
	f, ok := episodeOf(t, title, "s01e01")["file"].(map[string]any)
	if !ok || len(f) != 2 || f["name"] == "" || f["sizeBytes"] == nil {
		t.Errorf("only name and size: %v", f)
	}
	if f, ok := episodeOf(t, title, "s01e02")["file"]; ok {
		t.Errorf("s01e02 has no file: %v", f)
	}
}
