package app_test

import (
	"strings"
	"testing"

	"github.com/davepintodev/marquee/internal/debridfake"
	"github.com/davepintodev/marquee/internal/tmdbfake"
)

func languageTMDB(t *testing.T, original string) *tmdbfake.Fake {
	t.Helper()
	f := newTMDB(t)
	f.Replace(tmdbfake.Title{Kind: "movie", ID: 438631, Name: "Dune", Date: "2021-09-15", Overview: "Paul Atreides.", IMDb: "tt1160419", Language: original})
	return f
}

type releaseVerdict struct{ reason, message, id string }

func (r *schedRig) releaseReasons() map[string]releaseVerdict {
	r.t.Helper()
	v := r.mustCall("GET", "/api/titles/movie-438631/releases", "", 200)
	out := map[string]releaseVerdict{}
	for _, c := range v["candidates"].([]any) {
		rel := c.(map[string]any)
		out[rel["name"].(string)] = releaseVerdict{id: rel["id"].(string)}
	}
	for _, d := range v["dropped"].([]any) {
		m := d.(map[string]any)
		rel := m["release"].(map[string]any)
		out[rel["name"].(string)] = releaseVerdict{m["reason"].(string), m["message"].(string), rel["id"].(string)}
	}
	return out
}

func TestASpanishDubIsDroppedForAudioLanguageAndTheOwnerMayStillGrabIt(t *testing.T) {
	r := newSchedRigWith(t, false, languageTMDB(t, "en"), nil)
	url := r.cdn.Add("dune.mkv", debridfake.File{Data: debridfake.MKV(100 << 10)})
	r.aio.Answer("movie", duneID, results(
		listed{name: "Dune.2021.1080p.WEB-DL.mkv", size: 3000 << 20, url: url, languages: []string{"Spanish"}},
		listed{name: "Dune.2021.1080p.WEB-DL.x264.mkv", size: 3000 << 20, url: url, languages: []string{"English"}},
	))
	got := r.releaseReasons()
	dub := got["Dune.2021.1080p.WEB-DL.mkv"]
	if dub.reason != "audio_language" || !strings.HasPrefix(dub.message, "audio language: Spanish") {
		t.Fatalf("the dub is dropped for its audio language: %v", got)
	}
	if got["Dune.2021.1080p.WEB-DL.x264.mkv"].reason != "" {
		t.Errorf("the English release stays a candidate: %v", got)
	}
	d := r.mustCall("POST", "/api/titles/movie-438631/releases/"+dub.id+"/grab", "", 202)
	if d["releaseName"] != "Dune.2021.1080p.WEB-DL.mkv" {
		t.Errorf("the owner's pick is queued: %v", d)
	}
}

func TestTheSchedulerTakesTheEnglishReleaseOverASpanishDub(t *testing.T) {
	r := newSchedRigWith(t, false, languageTMDB(t, "en"), nil)
	url := r.cdn.Add("dune.mkv", debridfake.File{Data: debridfake.MKV(100 << 10)})
	r.aio.Answer("movie", duneID, results(
		listed{name: "Dune.2021.LATINO.1080p.WEB-DL.mkv", size: 3000 << 20, url: url},
		listed{name: "Dune.2021.1080p.WEB-DL.x264.mkv", size: 3000 << 20, url: url},
	))
	r.addMovie()
	r.step()
	d := r.downloads()
	if len(d) != 1 || d[0].(map[string]any)["releaseName"] != "Dune.2021.1080p.WEB-DL.x264.mkv" {
		t.Fatalf("downloads = %v", d)
	}
}

func TestAReleaseThatNamesNoLanguageIsJudgedByTheTitlesOriginalLanguage(t *testing.T) {
	for _, tc := range []struct {
		original string
		reason   string
	}{{"en", ""}, {"ja", "audio_language_unknown"}} {
		r := newSchedRigWith(t, false, languageTMDB(t, tc.original), nil)
		url := r.cdn.Add("dune.mkv", debridfake.File{Data: debridfake.MKV(100 << 10)})
		r.aio.Answer("movie", duneID, results(listed{name: "Dune.2021.1080p.WEB-DL.mkv", size: 3000 << 20, url: url}))
		got := r.releaseReasons()["Dune.2021.1080p.WEB-DL.mkv"]
		if got.reason != tc.reason {
			t.Errorf("original %s: reason %q, want %q (%s)", tc.original, got.reason, tc.reason, got.message)
		}
		if tc.reason != "" {
			if !strings.HasPrefix(got.message, "audio language unknown") {
				t.Errorf("message = %q", got.message)
			}
			r.mustCall("POST", "/api/titles/movie-438631/releases/"+got.id+"/grab", "", 202)
		}
	}
}

func TestTheOriginalLanguageIsAskedOfTMDBOnceAndKept(t *testing.T) {
	tm := languageTMDB(t, "ja")
	r := newSchedRigWith(t, false, tm, nil)
	url := r.cdn.Add("dune.mkv", debridfake.File{Data: debridfake.MKV(100 << 10)})
	r.aio.Answer("movie", duneID, results(listed{name: "Dune.2021.1080p.WEB-DL.mkv", size: 3000 << 20, url: url}))
	r.addMovie()
	r.step()
	if d := r.downloads(); len(d) != 0 {
		t.Fatalf("a Japanese original with unlabelled audio is not wanted in English: %v", d)
	}
	r.releaseReasons()
	r.releaseReasons()
	if e := r.entries("searched"); len(e) == 0 || !strings.Contains(e[0]["message"].(string), "1 audio language unknown") {
		t.Errorf("the history says why nothing was taken: %v", e)
	}
	before := tm.Hits("/3/movie/438631")
	r.releaseReasons()
	if got := tm.Hits("/3/movie/438631"); got != before {
		t.Errorf("a kept original language is not asked again: %d requests became %d", before, got)
	}
}

func TestAProfileThatWantsSpanishSubtitlesPrefersTheReleaseThatCarriesThem(t *testing.T) {
	r := newSchedRigWith(t, false, languageTMDB(t, "en"), withConfigFile(t, `{"profiles":{
		"subs":{"qualities":["WEBDL-1080p"],"subtitle_languages":["es-419","es"]}},
		"default_movie_profile":"subs","default_series_profile":"subs"}`))
	url := r.cdn.Add("dune.mkv", debridfake.File{Data: debridfake.MKV(100 << 10)})
	r.aio.Answer("movie", duneID, results(
		listed{name: "Dune.2021.1080p.WEB-DL.AMZN.mkv", size: 3000 << 20, url: url},
		listed{name: "Dune.2021.1080p.WEB-DL.ATVP.SUBS.SPA.mkv", size: 3000 << 20, url: url},
	))
	r.addMovie()
	r.step()
	d := r.downloads()
	if len(d) != 1 || d[0].(map[string]any)["releaseName"] != "Dune.2021.1080p.WEB-DL.ATVP.SUBS.SPA.mkv" {
		t.Fatalf("downloads = %v", d)
	}
}

func TestAParsedSpanishLanguageNextToSubsIsASubtitleAndTheReleaseIsStillChosen(t *testing.T) {
	r := newSchedRigWith(t, false, languageTMDB(t, "en"), withConfigFile(t, `{"profiles":{
		"subs":{"qualities":["WEBDL-1080p"],"subtitle_languages":["es-419","es"]}},
		"default_movie_profile":"subs","default_series_profile":"subs"}`))
	url := r.cdn.Add("dune.mkv", debridfake.File{Data: debridfake.MKV(100 << 10)})
	r.aio.Answer("movie", duneID, results(
		listed{name: "Dune.2021.1080p.WEB-DL.AMZN.mkv", size: 3000 << 20, url: url, languages: []string{"English"}},
		listed{name: "Dune.2021.1080p.WEB-DL.ATVP.SUBS.SPA.mkv", size: 3000 << 20, url: url, languages: []string{"Spanish"}},
	))
	if got := r.releaseReasons()["Dune.2021.1080p.WEB-DL.ATVP.SUBS.SPA.mkv"]; got.reason != "" {
		t.Fatalf("the release is not dropped for its subtitles: %+v", got)
	}
	r.addMovie()
	r.step()
	d := r.downloads()
	if len(d) != 1 || d[0].(map[string]any)["releaseName"] != "Dune.2021.1080p.WEB-DL.ATVP.SUBS.SPA.mkv" {
		t.Fatalf("downloads = %v", d)
	}
}

func TestAReleaseWithParsedSpanishSubtitlesIsPreferred(t *testing.T) {
	r := newSchedRigWith(t, false, languageTMDB(t, "en"), withConfigFile(t, `{"profiles":{
		"subs":{"qualities":["WEBDL-1080p"],"subtitle_languages":["es"]}},
		"default_movie_profile":"subs","default_series_profile":"subs"}`))
	url := r.cdn.Add("dune.mkv", debridfake.File{Data: debridfake.MKV(100 << 10)})
	r.aio.Answer("movie", duneID, results(
		listed{name: "Dune.2021.1080p.WEB-DL.AMZN.mkv", size: 3000 << 20, url: url, languages: []string{"English"}, subtitles: []string{"English"}},
		listed{name: "Dune.2021.1080p.WEB-DL.NF.mkv", size: 3000 << 20, url: url, languages: []string{"English"}, subtitles: []string{"English", "Spanish"}},
	))
	r.addMovie()
	r.step()
	d := r.downloads()
	if len(d) != 1 || d[0].(map[string]any)["releaseName"] != "Dune.2021.1080p.WEB-DL.NF.mkv" {
		t.Fatalf("downloads = %v", d)
	}
}
