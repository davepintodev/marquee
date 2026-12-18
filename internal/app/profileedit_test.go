package app_test

import (
	"database/sql"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/davepintodev/marquee/internal/debridfake"
)

// newProfileRig is marquee with two profiles in its config file, "low" the
// default of movies and "high" the default of series.
func newProfileRig(t *testing.T) *schedRig {
	t.Helper()
	return newSetRig(t, map[string]any{
		"profiles": map[string]any{
			"low":  map[string]any{"qualities": []string{"WEBDL-720p"}},
			"high": map[string]any{"qualities": []string{"WEBDL-1080p", "WEBDL-720p"}, "audio_languages": []string{"en", "es-mx"}},
		},
		"default_movie_profile":  "low",
		"default_series_profile": "high",
	}, nil, nil)
}

func (r *schedRig) profiles() map[string]map[string]any {
	r.t.Helper()
	out := map[string]map[string]any{}
	for _, p := range r.mustCall("GET", "/api/profiles", "", 200)["profiles"].([]any) {
		m := p.(map[string]any)
		out[m["name"].(string)] = m
	}
	return out
}

func (r *schedRig) profile(name string) map[string]any {
	r.t.Helper()
	p, ok := r.profiles()[name]
	if !ok {
		r.t.Fatalf("no profile %q in %v", name, r.profiles())
	}
	return p
}

func profileJSON(name string, qualities ...string) string {
	q := `"` + strings.Join(qualities, `","`) + `"`
	if name == "" {
		return fmt.Sprintf(`{"qualities":[%s]}`, q)
	}
	return fmt.Sprintf(`{"name":%q,"qualities":[%s]}`, name, q)
}

func TestProfilesListEachWithItsFieldsSourceDefaultFlagAndTheTitlesUsingIt(t *testing.T) {
	parallelService(t)
	r := newProfileRig(t)
	r.mustCall("POST", "/api/profiles", `{"name":"spare","qualities":["WEBDL-2160p"],"reject":["truehd"],"prefer":["dd+"],"sizeLimits":{"minMb":100,"maxMb":9000},"audioLanguages":["es"],"subtitleLanguages":["en","es-419"]}`, 201)
	r.mustCall("POST", "/api/titles", `{"kind":"movie","tmdbId":438631,"profile":"high"}`, 201)
	r.mustCall("POST", "/api/titles", `{"kind":"movie","tmdbId":7}`, 201)
	r.mustCall("POST", "/api/titles", `{"kind":"series","tmdbId":1408}`, 201)

	got := r.profiles()
	if len(got) != 3 {
		t.Fatalf("profiles: %v", got)
	}
	for name, want := range map[string]struct {
		source   string
		isDef    bool
		titles   float64
		audio    []any
		subtitle []any
	}{
		"low":   {"file", true, 1, []any{}, []any{}},
		"high":  {"file", true, 2, []any{"en", "es-MX"}, []any{}},
		"spare": {"saved", false, 0, []any{"es"}, []any{"en", "es-419"}},
	} {
		p := got[name]
		if p["source"] != want.source || p["isDefault"] != want.isDef || p["titles"] != want.titles {
			t.Errorf("%s: source %v, isDefault %v, titles %v; want %+v", name, p["source"], p["isDefault"], p["titles"], want)
		}
		if fmt.Sprint(p["audioLanguages"]) != fmt.Sprint(want.audio) || fmt.Sprint(p["subtitleLanguages"]) != fmt.Sprint(want.subtitle) {
			t.Errorf("%s languages: %v %v", name, p["audioLanguages"], p["subtitleLanguages"])
		}
	}
	spare := got["spare"]
	if limits := spare["sizeLimits"].(map[string]any); limits["minMb"] != float64(100) || limits["maxMb"] != float64(9000) {
		t.Errorf("limits: %v", limits)
	}
	if fmt.Sprint(spare["qualities"], spare["reject"], spare["prefer"]) != "[WEBDL-2160p] [truehd] [dd+]" {
		t.Errorf("fields: %v", spare)
	}
}

func TestTheBuiltInProfileIsListedAsTheDefaultAndASavedOneOfTheSameNameBeatsIt(t *testing.T) {
	parallelService(t)
	r := newSetRig(t, nil, nil, nil)
	d := r.profile("default")
	if d["source"] != "default" || d["isDefault"] != true || d["titles"] != float64(0) {
		t.Fatalf("built in: %v", d)
	}
	r.mustCall("PUT", "/api/profiles/default", profileJSON("", "WEBDL-720p"), 200)
	d = r.profile("default")
	if d["source"] != "saved" || fmt.Sprint(d["qualities"]) != "[WEBDL-720p]" {
		t.Fatalf("a saved profile beats the built-in one: %v", d)
	}
	r.mustCall("DELETE", "/api/profiles/default", "", 204)
	if d := r.profile("default"); d["source"] != "default" || len(d["qualities"].([]any)) < 5 {
		t.Errorf("deleting the saved one gives the built-in one back: %v", d)
	}
}

func TestASavedProfileBeatsAFileProfileOfTheSameNameAndDeletingItGivesTheFileOneBack(t *testing.T) {
	parallelService(t)
	r := newProfileRig(t)
	v := r.mustCall("PUT", "/api/profiles/low", `{"qualities":["WEBDL-1080p"],"reject":["dd"]}`, 200)
	if v["name"] != "low" || v["source"] != "saved" || fmt.Sprint(v["qualities"]) != "[WEBDL-1080p]" {
		t.Fatalf("saved: %v", v)
	}
	if p := r.profile("low"); p["source"] != "saved" || p["isDefault"] != true {
		t.Errorf("listed: %v", p)
	}
	r.mustCall("DELETE", "/api/profiles/low", "", 204)
	if p := r.profile("low"); p["source"] != "file" || fmt.Sprint(p["qualities"]) != "[WEBDL-720p]" {
		t.Errorf("the file's profile is back: %v", p)
	}
	if n := r.count(`SELECT COUNT(*) FROM profiles`); n != 0 {
		t.Errorf("%d rows left", n)
	}
}

func TestANewOrEditedProfileRanksTheNextSearchWithoutARestart(t *testing.T) {
	parallelService(t)
	r := newProfileRig(t)
	url := r.cdn.Add("dune.mkv", debridfake.File{Data: debridfake.MKV(100 << 10)})
	r.aio.Answer("movie", duneID, results(listed{name: "Dune.2021.1080p.WEB-DL.mkv", size: 300 << 20, url: url}))
	if cands, dropped := r.releases("/api/titles/movie-438631/releases"); len(cands) != 0 || len(dropped) != 1 {
		t.Fatalf("the low profile takes no 1080p: %v %v", cands, dropped)
	}

	r.mustCall("PUT", "/api/profiles/low", profileJSON("", "WEBDL-1080p", "WEBDL-720p"), 200)
	if cands, _ := r.releases("/api/titles/movie-438631/releases"); len(cands) != 1 {
		t.Fatalf("the edited profile takes the 1080p: %v", cands)
	}

	r.mustCall("POST", "/api/profiles", `{"name":"picky","qualities":["Bluray-2160p"]}`, 201)
	r.mustCall("POST", "/api/titles", `{"kind":"movie","tmdbId":438631,"profile":"picky"}`, 201)
	if cands, dropped := r.releases("/api/titles/movie-438631/releases"); len(cands) != 0 || len(dropped) != 1 {
		t.Fatalf("a new profile judges the title that names it: %v %v", cands, dropped)
	}
	r.mustCall("PUT", "/api/profiles/picky", profileJSON("", "WEBDL-1080p"), 200)
	if cands, _ := r.releases("/api/titles/movie-438631/releases"); len(cands) != 1 {
		t.Errorf("the title's own profile was edited: %v", cands)
	}
}

func TestTheSchedulersNextSearchUsesAnEditedProfile(t *testing.T) {
	parallelService(t)
	r := newProfileRig(t)
	url := r.cdn.Add("ep.mkv", debridfake.File{Data: debridfake.MKV(53 << 20)})
	r.aio.Answer("series", "tvdb:403000:1:1", results(listed{name: "Dune.Prophecy.S01E01.1080p.WEB-DL.mkv", size: 53 << 20, url: url, season: 1, ep: 1}))
	r.mustCall("POST", "/api/profiles", `{"name":"p720","qualities":["WEBDL-720p"]}`, 201)
	r.mustCall("POST", "/api/titles", `{"kind":"series","tmdbId":1408,"profile":"p720"}`, 201)
	r.step()
	if got := r.entries("searched"); len(got) == 0 {
		t.Fatalf("the search found nothing the profile takes: %v", r.history())
	}
	if len(r.entries("imported")) != 0 {
		t.Fatal("a 1080p release was taken by a 720p profile")
	}

	r.mustCall("PUT", "/api/profiles/p720", profileJSON("", "WEBDL-1080p"), 200)
	for range 4 {
		r.advance(25 * time.Hour)
		r.step()
	}
	waitFor(t, "the import", 20*time.Second, func() bool { return len(r.entries("imported")) == 1 })
}

func TestEditingAProfileOfATitleWithFilesSearchesNothingAndReplacesNoFile(t *testing.T) {
	parallelService(t)
	r := newProfileRig(t)
	url := r.cdn.Add("ep.mkv", debridfake.File{Data: debridfake.MKV(53 << 20)})
	r.aio.Answer("series", "tvdb:403000:1:1", results(listed{name: "Dune.Prophecy.S01E01.1080p.WEB-DL.mkv", size: 53 << 20, url: url, season: 1, ep: 1}))
	r.mustCall("POST", "/api/profiles", `{"name":"tv","qualities":["WEBDL-1080p"]}`, 201)
	r.mustCall("POST", "/api/titles", `{"kind":"series","tmdbId":1408,"profile":"tv"}`, 201)
	r.step()
	waitFor(t, "the import", 20*time.Second, func() bool { return len(r.entries("imported")) == 1 })
	files := tree(t, r.env["MARQUEE_SERIES_PATH"])
	if len(files) != 1 {
		t.Fatalf("library: %v", files)
	}
	path := filepath.Join(r.env["MARQUEE_SERIES_PATH"], files[0])
	before, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	r.step()
	searches := r.searchedID("tvdb:403000:1:1")
	all := r.searched()
	history := len(r.history())
	schedule := r.scheduleRows()

	r.mustCall("PUT", "/api/profiles/tv", profileJSON("", "WEBDL-2160p"), 200)
	if got := r.scheduleRows(); got != schedule {
		t.Errorf("the save changed the title's schedule:\n%s\nwas\n%s", got, schedule)
	}
	r.step()
	if got := r.searched(); got != all {
		t.Errorf("a step right after the save searched: %d searches, had %d", got, all)
	}
	for range 3 {
		r.advance(25 * time.Hour)
		r.step()
	}
	if got := r.searchedID("tvdb:403000:1:1"); got != searches {
		t.Errorf("the episode with a file was searched again: %d searches, had %d", got, searches)
	}
	if got := len(r.entries("imported")); got != 1 {
		t.Errorf("imports: %d", got)
	}
	if d := r.downloads(); len(d) != 0 {
		t.Errorf("a download was queued: %v", d)
	}
	after, err := os.Stat(path)
	if err != nil || !after.ModTime().Equal(before.ModTime()) || after.Size() != before.Size() {
		t.Errorf("the file changed: %v %v", after, err)
	}
	for _, e := range r.history()[:len(r.history())-history] {
		if k := e.(map[string]any)["kind"]; k != "searched" {
			t.Errorf("a new entry besides the other episodes' searches: %v", e)
		}
	}
}

func (r *schedRig) scheduleRows() string {
	r.t.Helper()
	rows, err := r.catalogDB().Query(`SELECT title_id, season, number, attempts, next_at, forced, follow_up FROM schedule ORDER BY title_id, season, number`)
	if err != nil {
		r.t.Fatal(err)
	}
	defer func() { _ = rows.Close() }()
	var out strings.Builder
	for rows.Next() {
		var id string
		var season, number, attempts, forced, followUp int
		var nextAt sql.NullInt64
		if err := rows.Scan(&id, &season, &number, &attempts, &nextAt, &forced, &followUp); err != nil {
			r.t.Fatal(err)
		}
		fmt.Fprintln(&out, id, season, number, attempts, nextAt, forced, followUp)
	}
	return out.String()
}

func TestAnInvalidProfileAnswers400NamingEachFieldAndStoresNothing(t *testing.T) {
	parallelService(t)
	r := newProfileRig(t)
	r.mustCall("POST", "/api/profiles", `{"name":"x","qualities":["WEBDL-1080p","Ultra-HD"]}`, 400)
	for _, c := range []struct {
		name, body string
		fields     []string
	}{
		{"unknown quality", `{"name":"x","qualities":["WEBDL-1080p","Ultra-HD"]}`, []string{"qualities"}},
		{"empty qualities", `{"name":"x","qualities":[]}`, []string{"qualities"}},
		{"no qualities", `{"name":"x"}`, []string{"qualities"}},
		{"unknown reject tag", `{"name":"x","qualities":["DVD"],"reject":["atmos2"]}`, []string{"reject"}},
		{"unknown prefer tag", `{"name":"x","qualities":["DVD"],"prefer":["nope"]}`, []string{"prefer"}},
		{"negative minimum", `{"name":"x","qualities":["DVD"],"sizeLimits":{"minMb":-1,"maxMb":0}}`, []string{"sizeLimits.minMb"}},
		{"negative maximum", `{"name":"x","qualities":["DVD"],"sizeLimits":{"minMb":0,"maxMb":-5}}`, []string{"sizeLimits.maxMb"}},
		{"minimum above maximum", `{"name":"x","qualities":["DVD"],"sizeLimits":{"minMb":500,"maxMb":100}}`, []string{"sizeLimits"}},
		{"bad audio language", `{"name":"x","qualities":["DVD"],"audioLanguages":["english"]}`, []string{"audioLanguages"}},
		{"bad subtitle language", `{"name":"x","qualities":["DVD"],"subtitleLanguages":["en","zz"]}`, []string{"subtitleLanguages"}},
		{"no name", `{"qualities":["DVD"]}`, []string{"name"}},
		{"blank name", `{"name":"  ","qualities":["DVD"]}`, []string{"name"}},
		{"name with a slash", `{"name":"a/b","qualities":["DVD"]}`, []string{"name"}},
		{"several at once", `{"name":"","qualities":[],"reject":["x"],"sizeLimits":{"minMb":-1},"audioLanguages":["??"]}`, []string{"audioLanguages", "name", "qualities", "reject", "sizeLimits.minMb"}},
	} {
		rep := r.bad("POST", "/api/profiles", c.body)
		if rep.status != 400 {
			t.Errorf("%s: %d %s", c.name, rep.status, rep.body)
			continue
		}
		v := rep.json(t)
		got := failedKeys(v)
		if !slices.Equal(got, c.fields) {
			t.Errorf("%s: failures name %v, want %v (%v)", c.name, got, c.fields, v)
		}
		if v["error"] == "" {
			t.Errorf("%s: no reason", c.name)
		}
	}
	v := r.bad("PUT", "/api/profiles/low", `{"qualities":["Remux-1080p"],"sizeLimits":{"minMb":-3}}`).json(t)
	if !slices.Equal(failedKeys(v), []string{"sizeLimits.minMb"}) {
		t.Errorf("edit: %v", v)
	}
	if p := r.profile("low"); p["source"] != "file" || fmt.Sprint(p["qualities"]) != "[WEBDL-720p]" {
		t.Errorf("the failed edit changed the profile: %v", p)
	}
	if n := r.count(`SELECT COUNT(*) FROM profiles`); n != 0 {
		t.Errorf("%d profiles stored", n)
	}
	if got := len(r.profiles()); got != 2 {
		t.Errorf("profiles listed: %d", got)
	}
	for _, body := range []string{`not json`, `[]`, `{"name":"x","qualities":"DVD"}`, `{"name":"x","qualities":["DVD"],"extra":1}`, `{"name":"x","qualities":["DVD"],"sizeLimits":{"minMb":1.5}}`} {
		if rep := r.bad("POST", "/api/profiles", body); rep.status != 400 {
			t.Errorf("%s: %d %s", body, rep.status, rep.body)
		}
	}
}

func TestAddingAProfileWhoseNameIsTakenAndEditingOrDeletingOneThatIsNotThereAreRefused(t *testing.T) {
	parallelService(t)
	r := newProfileRig(t)
	if v := r.mustCall("POST", "/api/profiles", profileJSON("low", "DVD"), 409); v["error"] == "" {
		t.Errorf("a file profile's name is taken: %v", v)
	}
	r.mustCall("PUT", "/api/profiles/ghost", profileJSON("", "DVD"), 404)
	r.mustCall("DELETE", "/api/profiles/ghost", "", 404)
}

func TestADeleteOfAProfileInUseOrADefaultAnswers409WithTheReasonAndKeepsIt(t *testing.T) {
	parallelService(t)
	r := newProfileRig(t)
	r.mustCall("POST", "/api/profiles", profileJSON("used", "DVD"), 201)
	r.mustCall("POST", "/api/profiles", profileJSON("fallback", "DVD"), 201)
	r.mustCall("POST", "/api/titles", `{"kind":"movie","tmdbId":438631,"profile":"used"}`, 201)
	r.mustCall("POST", "/api/titles", `{"kind":"movie","tmdbId":7,"profile":"used"}`, 201)
	r.save(`{"default_series_profile":"fallback"}`, 200)

	v := r.mustCall("DELETE", "/api/profiles/used", "", 409)
	if msg := fmt.Sprint(v["error"]); !strings.Contains(msg, "2 titles") {
		t.Errorf("in use: %v", v)
	}
	v = r.mustCall("DELETE", "/api/profiles/fallback", "", 409)
	if msg := fmt.Sprint(v["error"]); !strings.Contains(msg, "default") || !strings.Contains(msg, "series") {
		t.Errorf("default: %v", v)
	}
	v = r.mustCall("DELETE", "/api/profiles/low", "", 409)
	if msg := fmt.Sprint(v["error"]); !strings.Contains(msg, "config file") {
		t.Errorf("a file profile cannot be deleted here: %v", v)
	}
	for _, name := range []string{"used", "fallback", "low", "high"} {
		r.profile(name)
	}
	if n := r.count(`SELECT COUNT(*) FROM profiles`); n != 2 {
		t.Errorf("%d rows", n)
	}

	r.mustCall("PATCH", "/api/titles/movie-438631", `{"profile":null}`, 200)
	r.mustCall("PATCH", "/api/titles/movie-7", `{"profile":"high"}`, 200)
	r.mustCall("DELETE", "/api/profiles/used", "", 204)
	if _, ok := r.profiles()["used"]; ok {
		t.Error("the profile is still listed")
	}
	if n := r.count(`SELECT COUNT(*) FROM profiles WHERE name = 'used'`); n != 0 {
		t.Errorf("the profile is still stored: %d", n)
	}
}

func TestAnUnusedProfileIsDeletedFromTheListAndTheDatabase(t *testing.T) {
	parallelService(t)
	r := newProfileRig(t)
	r.mustCall("POST", "/api/profiles", profileJSON("spare", "DVD"), 201)
	if n := r.count(`SELECT COUNT(*) FROM profiles`); n != 1 {
		t.Fatalf("%d rows", n)
	}
	r.mustCall("DELETE", "/api/profiles/spare", "", 204)
	if _, ok := r.profiles()["spare"]; ok {
		t.Error("still listed")
	}
	if n := r.count(`SELECT COUNT(*) FROM profiles`); n != 0 {
		t.Errorf("%d rows", n)
	}
	r.mustCall("DELETE", "/api/profiles/spare", "", 404)
}

func TestASavedProfileSurvivesARestartAndIsStillUsed(t *testing.T) {
	parallelService(t)
	r := newProfileRig(t)
	url := r.cdn.Add("dune.mkv", debridfake.File{Data: debridfake.MKV(100 << 10)})
	r.aio.Answer("movie", duneID, results(listed{name: "Dune.2021.1080p.WEB-DL.mkv", size: 300 << 20, url: url, languages: []string{"en"}}))
	r.mustCall("POST", "/api/profiles", `{"name":"kept","qualities":["WEBDL-1080p"],"audioLanguages":["fr"]}`, 201)
	r.mustCall("PUT", "/api/profiles/low", profileJSON("", "WEBDL-1080p"), 200)
	r.save(`{"default_movie_profile":"kept"}`, 200)
	r.stop()
	r.start()

	if p := r.profile("kept"); p["source"] != "saved" || fmt.Sprint(p["audioLanguages"]) != "[fr]" || p["isDefault"] != true {
		t.Errorf("kept: %v", p)
	}
	if p := r.profile("low"); p["source"] != "saved" || fmt.Sprint(p["qualities"]) != "[WEBDL-1080p]" {
		t.Errorf("an edited file profile: %v", p)
	}
	if v := r.mustCall("GET", "/api/profiles", "", 200); v["defaultMovieProfile"] != "kept" {
		t.Errorf("defaults: %v", v)
	}
	if _, dropped := r.releases("/api/titles/movie-438631/releases"); len(dropped) != 1 {
		t.Errorf("the saved profile (French audio only) still judges the search: %v", dropped)
	}
	r.mustCall("PUT", "/api/profiles/kept", `{"qualities":["WEBDL-1080p"],"audioLanguages":["en"]}`, 200)
	if cands, _ := r.releases("/api/titles/movie-438631/releases"); len(cands) != 1 {
		t.Errorf("an edit after the restart applies: %v", cands)
	}
}
