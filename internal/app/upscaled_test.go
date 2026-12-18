package app_test

import (
	"strings"
	"testing"

	"github.com/davepintodev/marquee/internal/debridfake"
)

func TestUpscaledAndRegradedReleasesFollowTheProfile(t *testing.T) {
	parallelService(t)
	r := newProfileRig(t)
	url := r.cdn.Add("dune.mkv", debridfake.File{Data: debridfake.MKV(100 << 10)})
	r.aio.Answer("movie", duneID, results(
		listed{name: "Dune.2021.1080p.WEB-DL.Upscaled.mkv", size: 3000 << 20, url: url, upscaled: true},
		listed{name: "Dune.2021.1080p.WEB-DL.Regraded.mkv", size: 3000 << 20, url: url, regraded: true},
		listed{name: "Dune.2021.1080p.WEB-DL.mkv", size: 3000 << 20, url: url},
	))
	const up, re, plain = "Dune.2021.1080p.WEB-DL.Upscaled.mkv", "Dune.2021.1080p.WEB-DL.Regraded.mkv", "Dune.2021.1080p.WEB-DL.mkv"

	if p := r.profile("low"); p["rejectUpscaled"] != true || p["rejectRegraded"] != false {
		t.Fatalf("a profile that says nothing rejects upscaled and allows regraded: %v", p)
	}
	r.mustCall("PUT", "/api/profiles/low", profileJSON("", "WEBDL-1080p"), 200)
	got := dropReasons(r)
	if g, ok := got[up]; !ok || g[0] != "profile_rejected" || !strings.Contains(g[1], "upscaled") {
		t.Errorf("upscaled by default: %v", g)
	}
	if g, ok := got[re]; ok {
		t.Errorf("regraded is allowed by default: %v", g)
	}

	saved := r.mustCall("PUT", "/api/profiles/low", `{"qualities":["WEBDL-1080p"],"rejectUpscaled":true,"rejectRegraded":true}`, 200)
	if saved["rejectUpscaled"] != true || saved["rejectRegraded"] != true {
		t.Fatalf("the saved profile: %v", saved)
	}
	got = dropReasons(r)
	if g, ok := got[re]; !ok || g[0] != "profile_rejected" || !strings.Contains(g[1], "regraded") {
		t.Errorf("regraded once rejected: %v", g)
	}
	if g, ok := got[plain]; ok {
		t.Errorf("a plain release stays a candidate: %v", g)
	}

	r.mustCall("PUT", "/api/profiles/low", `{"qualities":["WEBDL-1080p"],"rejectUpscaled":false,"rejectRegraded":false}`, 200)
	if p := r.profile("low"); p["rejectUpscaled"] != false || p["rejectRegraded"] != false {
		t.Fatalf("both off: %v", p)
	}
	cands, dropped := r.releases("/api/titles/movie-438631/releases")
	if len(cands) != 3 || len(dropped) != 0 {
		t.Errorf("with both off nothing is dropped for it: %v %v", cands, dropped)
	}
}

func dropReasons(r *schedRig) map[string][2]string {
	r.t.Helper()
	out := map[string][2]string{}
	for _, d := range r.mustCall("GET", "/api/titles/movie-438631/releases", "", 200)["dropped"].([]any) {
		m := d.(map[string]any)
		out[m["release"].(map[string]any)["name"].(string)] = [2]string{m["reason"].(string), m["message"].(string)}
	}
	return out
}
