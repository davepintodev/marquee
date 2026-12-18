package app_test

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/davepintodev/marquee/internal/app"
	"github.com/davepintodev/marquee/internal/config"
	"github.com/davepintodev/marquee/internal/debridfake"
	"github.com/davepintodev/marquee/internal/jellyfinfake"
	"github.com/davepintodev/marquee/internal/tmdbfake"
	"github.com/davepintodev/marquee/internal/torboxfake"
)

// newSetRig is marquee with its TMDB key, AIOStreams and Jellyfin addresses
// in the config file, not the environment, so a save can change them. file
// adds to what the file holds; envTweak and tweak change the environment
// and the service's options.
func newSetRig(t *testing.T, file map[string]any, envTweak func(map[string]string), tweak func(*app.Options)) *schedRig {
	t.Helper()
	return newSchedRigTweaked(t, false, newTMDB(t), func(env map[string]string) {
		f := map[string]any{}
		for envName, key := range map[string]string{
			"MARQUEE_AIOSTREAMS_MANIFEST_URL": "aiostreams_manifest_url",
			"MARQUEE_TMDB_KEY":                "tmdb_key",
			"MARQUEE_JELLYFIN_URL":            "jellyfin_url",
			"MARQUEE_JELLYFIN_KEY":            "jellyfin_key",
		} {
			f[key] = env[envName]
			delete(env, envName)
		}
		for k, v := range file {
			f[k] = v
		}
		data, err := json.Marshal(f)
		if err != nil {
			t.Fatal(err)
		}
		path := filepath.Join(t.TempDir(), "marquee.json")
		if err := os.WriteFile(path, data, 0o600); err != nil {
			t.Fatal(err)
		}
		env["MARQUEE_CONFIG"] = path
		if envTweak != nil {
			envTweak(env)
		}
	}, tweak)
}

func (r *schedRig) settings() map[string]map[string]any {
	r.t.Helper()
	out := map[string]map[string]any{}
	for _, s := range r.mustCall("GET", "/api/settings", "", 200)["settings"].([]any) {
		m := s.(map[string]any)
		out[m["key"].(string)] = m
	}
	return out
}

func (r *schedRig) setting(key string) map[string]any {
	r.t.Helper()
	s, ok := r.settings()[key]
	if !ok {
		r.t.Fatalf("no setting %s", key)
	}
	return s
}

func (r *schedRig) save(body string, want int) map[string]any {
	r.t.Helper()
	return r.mustCall("PATCH", "/api/settings", body, want)
}

func savedCheck(v map[string]any, id string) map[string]any {
	for _, c := range v["checks"].([]any) {
		if m := c.(map[string]any); m["id"] == id {
			return m
		}
	}
	return nil
}

func failedKeys(v map[string]any) []string {
	var keys []string
	for _, f := range v["failures"].([]any) {
		keys = append(keys, f.(map[string]any)["key"].(string))
	}
	slices.Sort(keys)
	return keys
}

func TestSettingsListsEverySettingWithItsGroupValueSourceAndLock(t *testing.T) {
	parallelService(t)
	r := newSetRig(t, map[string]any{"rescan_interval": "10m"}, nil, nil)
	reply := r.call("GET", "/api/settings", "")
	if reply.status != 200 {
		t.Fatalf("status %d: %s", reply.status, reply.body)
	}
	got := r.settings()
	if len(got) != len(config.Defs) {
		t.Errorf("%d settings listed, want %d", len(got), len(config.Defs))
	}
	for _, d := range config.Defs {
		s, ok := got[d.Key]
		if !ok || s["group"] != d.Group || s["label"] == "" {
			t.Errorf("%s: %v", d.Key, s)
		}
	}

	if s := got["tmdb_key"]; s["secret"] != true || s["value"] != nil || s["set"] != true || s["source"] != "file" || s["editable"] != true || s["envVar"] != nil {
		t.Errorf("a secret from the file is write only: %v", s)
	}
	if s := got["omdb_key"]; s["set"] != false || s["source"] != "default" || s["clearable"] != true {
		t.Errorf("an optional secret nobody set: %v", s)
	}
	if s := got["api_token"]; s["source"] != "env" || s["envVar"] != "MARQUEE_API_TOKEN" || s["editable"] != false || s["value"] != nil || s["set"] != true {
		t.Errorf("the API token is read only and only set or unset: %v", s)
	}
	if s := got["movies_path"]; s["source"] != "env" || s["editable"] != false || s["value"] != r.env["MARQUEE_MOVIES_PATH"] {
		t.Errorf("a path is read only and shown: %v", s)
	}
	if s := got["rescan_interval"]; s["value"] != "10m" || s["source"] != "file" || s["type"] != "duration" {
		t.Errorf("rescan_interval: %v", s)
	}
	if s := got["torbox_max_active"]; s["value"] != float64(2) || s["source"] != "default" || s["type"] != "integer" {
		t.Errorf("torbox_max_active: %v", s)
	}
	if s := got["dry_run"]; s["value"] != false || s["source"] != "default" {
		t.Errorf("dry_run: %v", s)
	}
	if s := got["default_movie_profile"]; s["value"] != "default" || s["type"] != "profile" {
		t.Errorf("default_movie_profile: %v", s)
	}
	for _, secret := range []string{tmdbfake.Key, jellyfinfake.Key, r.aio.ManifestURL(), testToken} {
		if strings.Contains(string(reply.body), secret) {
			t.Errorf("the settings leak %q", secret)
		}
	}
}

func TestASavedTMDBKeyIsUsedByTheNextSearchWithoutARestart(t *testing.T) {
	parallelService(t)
	r := newSetRig(t, nil, nil, nil)
	r.mustCall("GET", "/api/search?q=dune", "", 200)

	v := r.save(`{"tmdb_key":"a-wrong-key"}`, 200)
	if c := savedCheck(v, "tmdb"); c == nil || c["status"] != "error" {
		t.Errorf("saving a key runs TMDB's Health check, and a refused key shows: %v", v["checks"])
	}
	if s := r.setting("tmdb_key"); s["source"] != "saved" || s["set"] != true {
		t.Errorf("a failed check keeps the value saved: %v", s)
	}
	if reply := r.call("GET", "/api/search?q=prophecy", ""); reply.status != 502 {
		t.Errorf("the next search must use the saved key: %d %s", reply.status, reply.body)
	}

	v = r.save(fmt.Sprintf(`{"tmdb_key":%q}`, tmdbfake.Key), 200)
	if c := savedCheck(v, "tmdb"); c == nil || c["status"] != "ok" {
		t.Errorf("the check after a good key: %v", v["checks"])
	}
	r.mustCall("GET", "/api/search?q=documentary", "", 200)
}

func TestASavedRescanIntervalRestartsTheTimerAndARevertGoesBackToTheFile(t *testing.T) {
	parallelService(t)
	timer := newRescanTimer()
	r := newSetRig(t, map[string]any{"rescan_interval": "10m"}, nil, timer.opt)
	timer.waitAsked(t, 10*time.Minute)

	r.save(`{"rescan_interval":"45s"}`, 200)
	waitFor(t, "the timer to be remade", 5*time.Second, func() bool { return time.Duration(timer.asked.Load()) == 45*time.Second })
	if s := r.setting("rescan_interval"); s["value"] != "45s" || s["source"] != "saved" {
		t.Errorf("rescan_interval: %v", s)
	}

	// A save that changes nothing sends no signal; the later change is
	// handled after it, so one more timer by then means the same save made none.
	built := timer.built.Load()
	r.save(`{"rescan_interval":"45s"}`, 200)
	r.save(`{"rescan_interval":"50s"}`, 200)
	timer.waitAsked(t, 50*time.Second)
	if got := timer.built.Load(); got != built+1 {
		t.Errorf("saving the same interval remade the timer: %d built since, want 1", got-built)
	}

	r.save(`{"rescan_interval":null}`, 200)
	waitFor(t, "the timer to go back to the file's interval", 5*time.Second, func() bool { return time.Duration(timer.asked.Load()) == 10*time.Minute })
	if s := r.setting("rescan_interval"); s["value"] != "10m" || s["source"] != "file" {
		t.Errorf("a revert falls back to the file: %v", s)
	}

	built = timer.built.Load()
	n, _ := timer.appliedN()
	r.save(`{"rescan_interval":"0"}`, 200)
	n = timer.waitApplied(t, n, 0)
	if got := timer.built.Load(); got != built {
		t.Errorf("an interval of zero made a timer: %d built since, want 0", got-built)
	}
	r.save(`{"rescan_interval":"20s"}`, 200)
	timer.waitApplied(t, n, 20*time.Second)
	if got := timer.built.Load(); got != built+1 {
		t.Errorf("setting 20s after zero built %d timers since, want 1", got-built)
	}
}

func TestRevertingASettingGoesBackToItsDefault(t *testing.T) {
	parallelService(t)
	r := newSetRig(t, nil, nil, nil)
	r.save(`{"torbox_max_active":5,"torbox_stall_timeout":"10m","torbox_delete_on_complete":false,"dry_run":true}`, 200)
	s := r.settings()
	if s["torbox_max_active"]["value"] != float64(5) || s["torbox_max_active"]["source"] != "saved" ||
		s["torbox_stall_timeout"]["value"] != "10m" || s["torbox_delete_on_complete"]["value"] != false || s["dry_run"]["value"] != true {
		t.Fatalf("saved: %v", s)
	}
	r.save(`{"torbox_max_active":null,"torbox_stall_timeout":null,"torbox_delete_on_complete":null,"dry_run":null}`, 200)
	s = r.settings()
	for key, want := range map[string]any{"torbox_max_active": float64(2), "torbox_stall_timeout": "30m", "torbox_delete_on_complete": true, "dry_run": false} {
		if s[key]["value"] != want || s[key]["source"] != "default" {
			t.Errorf("%s after a revert: %v", key, s[key])
		}
	}
}

func TestSavingTheTorBoxKeyTurnsUncachedReleasesOnAndClearingItTurnsThemOffWithItsHealthCheck(t *testing.T) {
	parallelService(t)
	tb := torboxfake.New()
	t.Cleanup(tb.Close)
	r := newSetRig(t, nil, nil, func(o *app.Options) { o.TorBoxAPIBase = tb.APIBase(); o.TorBoxPoll = 10 * time.Millisecond })
	r.aio.Answer("series", ep1ID, results(listed{name: ep1Name, size: epSize, uncached: true, hash: hashA, season: 1, ep: 1}))
	r.mustCall("POST", "/api/titles", seriesBody, 201)
	const releases = "/api/titles/series-1408/releases?episode=s01e01"
	if cands, dropped := r.releases(releases); len(cands) != 0 || len(dropped) != 1 {
		t.Fatalf("without a key the uncached release is dropped: %v %v", cands, dropped)
	}
	if slices.Contains(healthIDs(r.realSvc), "torbox") {
		t.Fatal("TorBox is on Health without a key")
	}

	v := r.save(fmt.Sprintf(`{"torbox_api_key":%q}`, torboxfake.Key), 200)
	if c := savedCheck(v, "torbox"); c == nil || c["status"] != "ok" {
		t.Errorf("the save carries TorBox's check: %v", v["checks"])
	}
	if cands, dropped := r.releases(releases); len(cands) != 1 || len(dropped) != 0 {
		t.Errorf("with a key the uncached release is a candidate: %v %v", cands, dropped)
	}
	if !slices.Contains(healthIDs(r.realSvc), "torbox") {
		t.Error("TorBox is missing from Health after its key was saved")
	}

	v = r.save(`{"torbox_api_key":""}`, 200)
	if c := savedCheck(v, "torbox"); c != nil {
		t.Errorf("a cleared key has no check: %v", c)
	}
	if s := r.setting("torbox_api_key"); s["set"] != false || s["source"] != "saved" {
		t.Errorf("a cleared key: %v", s)
	}
	if slices.Contains(healthIDs(r.realSvc), "torbox") {
		t.Error("Health still lists TorBox after its key was cleared")
	}
	if cands, dropped := r.releases(releases); len(cands) != 0 || len(dropped) != 1 {
		t.Errorf("clearing the key turns uncached releases off again: %v %v", cands, dropped)
	}
}

func TestADownloadCachingWhenSettingsAreSavedFinishesWithTheOldOnesAndTheNextGrabUsesTheNewOnes(t *testing.T) {
	parallelService(t)
	tb := torboxfake.New()
	t.Cleanup(tb.Close)
	r := newSetRig(t, map[string]any{"torbox_api_key": torboxfake.Key}, nil, func(o *app.Options) {
		o.TorBoxAPIBase = tb.APIBase()
		o.TorBoxPoll = 10 * time.Millisecond
	})
	rig := &tbRig{r, tb}
	aio2 := newAIO(t)
	rig.episodeFile(hashA, ep1Name)
	r.aio.Answer("series", ep1ID, results(listed{name: ep1Name, size: epSize, uncached: true, hash: hashA, season: 1, ep: 1}))
	r.mustCall("POST", "/api/titles", seriesBody, 201)
	r.step()
	id := rig.torrentIDs(1)[0]
	tb.Step(id, 0.4, 1000)
	rig.waitCaching(40)

	before := len(r.aio.Searches())
	v := r.save(fmt.Sprintf(`{"torbox_api_key":"another-key","aiostreams_manifest_url":%q}`, aio2.ManifestURL()), 200)
	if c := savedCheck(v, "torbox"); c == nil || c["status"] != "error" {
		t.Errorf("the new TorBox key is refused: %v", v["checks"])
	}
	if c := savedCheck(v, "aiostreams"); c == nil {
		t.Errorf("the save carries AIOStreams' check: %v", v["checks"])
	}

	// The running download keeps the key it started with: TorBox's fake refuses any other.
	tb.Present(id)
	waitFor(t, "the download to finish", 30*time.Second, func() bool { return len(r.entries("imported")) == 1 })
	waitFor(t, "the imported torrent to be deleted", 5*time.Second, func() bool { return slices.Contains(tb.Deleted(), id) })
	if n := len(r.aio.Searches()); n != before {
		t.Errorf("the old AIOStreams was searched %d more times after the save", n-before)
	}

	aio2.Answer("series", ep2ID, results(listed{name: ep2Name, size: epSize, uncached: true, hash: hashB, season: 1, ep: 2}))
	r.advance(time.Minute)
	r.step()
	if len(aio2.Searches()) == 0 {
		t.Fatal("the next search did not go to the saved AIOStreams address")
	}
	waitFor(t, "the next grab to fail on the new TorBox key", 10*time.Second, func() bool {
		for _, e := range r.entries("failed") {
			if strings.Contains(fmt.Sprint(e["message"]), "TorBox did not accept") {
				return true
			}
		}
		return false
	})
	if n := len(r.aio.Searches()); n != before {
		t.Errorf("the old AIOStreams was searched %d more times for the next episode", n-before)
	}
}

func TestASettingAnEnvironmentVariableSetsIsLockedAndRefusedByName(t *testing.T) {
	parallelService(t)
	r := newSetRig(t, nil, func(env map[string]string) { env["MARQUEE_OMDB_KEY"] = "omdb-SECRETenv" }, nil)
	s := r.setting("omdb_key")
	if s["source"] != "env" || s["envVar"] != "MARQUEE_OMDB_KEY" || s["editable"] != false || s["set"] != true {
		t.Fatalf("omdb_key: %v", s)
	}

	v := r.save(`{"omdb_key":"omdb-SECRETsaved","rescan_interval":"5m"}`, 400)
	if !strings.Contains(fmt.Sprint(v["error"]), "MARQUEE_OMDB_KEY") || !slices.Equal(failedKeys(v), []string{"omdb_key"}) {
		t.Errorf("the refusal names the variable: %v", v)
	}
	if r.setting("rescan_interval")["source"] == "saved" {
		t.Error("the valid field of a refused save was stored")
	}

	delete(r.env, "MARQUEE_OMDB_KEY")
	r.stop()
	r.start()
	if s := r.setting("omdb_key"); s["source"] != "default" || s["set"] != false {
		t.Errorf("nothing of the refused save was stored: %v", s)
	}
}

func TestASaveWithAnInvalidFieldStoresNothingAndNamesEveryInvalidSetting(t *testing.T) {
	parallelService(t)
	timer := newRescanTimer()
	r := newSetRig(t, map[string]any{"rescan_interval": "10m"}, nil, timer.opt)
	timer.waitAsked(t, 10*time.Minute)
	built := timer.built.Load()

	v := r.save(`{"rescan_interval":"15m","jellyfin_url":"not a url SECRETURL","torbox_max_active":0,"torbox_stall_timeout":"soon","default_movie_profile":"nope","dry_run":"yes","omdb_key":7}`, 400)
	want := []string{"default_movie_profile", "dry_run", "jellyfin_url", "omdb_key", "torbox_max_active", "torbox_stall_timeout"}
	if got := failedKeys(v); !slices.Equal(got, want) {
		t.Errorf("failures %v, want %v: %v", got, want, v)
	}
	if strings.Contains(fmt.Sprint(v), "SECRETURL") {
		t.Errorf("the error quotes a value: %v", v)
	}
	for _, key := range want {
		if !strings.Contains(fmt.Sprint(v["error"]), key) {
			t.Errorf("the error does not name %s: %v", key, v["error"])
		}
	}
	if s := r.setting("rescan_interval"); s["source"] != "file" || s["value"] != "10m" {
		t.Errorf("the valid field was stored: %v", s)
	}
	for key, s := range r.settings() {
		if s["source"] == "saved" {
			t.Errorf("%s was stored", key)
		}
	}
	time.Sleep(50 * time.Millisecond)
	if timer.built.Load() != built || time.Duration(timer.asked.Load()) != 10*time.Minute {
		t.Error("the running config changed")
	}

	if r.bad("PATCH", "/api/settings", `{}`).status != 400 || r.bad("PATCH", "/api/settings", `[1]`).status != 400 {
		t.Error("a body with no setting is refused")
	}
}

func TestAReadOnlySettingIsRefusedByName(t *testing.T) {
	parallelService(t)
	r := newSetRig(t, nil, nil, nil)
	v := r.save(`{"movies_path":"/x","series_path":"/x","temp_path":"/x","listen":":1","data_dir":"/x","api_token":"x"}`, 400)
	want := []string{"api_token", "data_dir", "listen", "movies_path", "series_path", "temp_path"}
	if got := failedKeys(v); !slices.Equal(got, want) {
		t.Errorf("failures %v, want %v", got, want)
	}
	if reply := r.call("PATCH", "/api/settings", `{"no_such_setting":1}`); reply.status != 400 || !strings.Contains(string(reply.body), "no_such_setting") {
		t.Errorf("an unknown setting: %d %s", reply.status, reply.body)
	}
}

func TestClearingAnOptionalSettingTurnsItsFeatureOffAndAnEssentialOneIsRefused(t *testing.T) {
	parallelService(t)
	r := newSetRig(t, map[string]any{"omdb_key": "omdb-file-key"}, nil, nil)
	if !slices.Contains(healthIDs(r.realSvc), "jellyfin") {
		t.Fatal("Jellyfin is not on Health")
	}
	r.save(`{"jellyfin_url":"","omdb_key":""}`, 200)
	if slices.Contains(healthIDs(r.realSvc), "jellyfin") {
		t.Error("clearing the Jellyfin URL leaves its Health check")
	}
	if s := r.setting("omdb_key"); s["set"] != false || s["source"] != "saved" {
		t.Errorf("a cleared key beats the file's: %v", s)
	}

	for _, body := range []string{`{"tmdb_key":""}`, `{"aiostreams_manifest_url":"  "}`, `{"rescan_interval":""}`} {
		v := r.save(body, 400)
		if len(failedKeys(v)) != 1 {
			t.Errorf("%s: %v", body, v)
		}
	}
	if s := r.setting("tmdb_key"); s["set"] != true || s["source"] != "file" {
		t.Errorf("the refused clear changed the key: %v", s)
	}

	r.save(`{"omdb_key":null,"jellyfin_url":null}`, 200)
	if s := r.setting("omdb_key"); s["set"] != true || s["source"] != "file" {
		t.Errorf("a revert goes back to the file: %v", s)
	}
	if !slices.Contains(healthIDs(r.realSvc), "jellyfin") {
		t.Error("reverting the Jellyfin URL does not bring its check back")
	}
}

func TestSavingAnAddressRunsItsHealthCheckAndAFailingCheckStillLeavesItSaved(t *testing.T) {
	parallelService(t)
	r := newSetRig(t, nil, nil, nil)
	v := r.save(`{"jellyfin_url":"http://127.0.0.1:1"}`, 200)
	if c := savedCheck(v, "jellyfin"); c == nil || c["status"] != "error" {
		t.Errorf("an unreachable Jellyfin: %v", v["checks"])
	}
	if s := r.setting("jellyfin_url"); s["source"] != "saved" || s["value"] != "http://127.0.0.1:1" {
		t.Errorf("a failing check keeps the value: %v", s)
	}
	v = r.save(fmt.Sprintf(`{"jellyfin_url":%q}`, r.jf.URL), 200)
	if c := savedCheck(v, "jellyfin"); c == nil || c["status"] != "ok" {
		t.Errorf("Jellyfin is reachable again: %v", v["checks"])
	}
	if v := r.save(`{"rescan_interval":"20m"}`, 200); len(v["checks"].([]any)) != 0 {
		t.Errorf("a setting with no service has no check: %v", v["checks"])
	}
}

func TestASavedValueSurvivesARestartUnlessAnEnvironmentVariableOverridesIt(t *testing.T) {
	parallelService(t)
	r := newSetRig(t, map[string]any{"rescan_interval": "10m"}, nil, nil)
	r.save(`{"rescan_interval":"7m","torbox_max_active":4,"omdb_key":"omdb-saved-key"}`, 200)
	r.stop()
	r.start()
	s := r.settings()
	if s["rescan_interval"]["value"] != "7m" || s["rescan_interval"]["source"] != "saved" ||
		s["torbox_max_active"]["value"] != float64(4) || s["omdb_key"]["set"] != true || s["omdb_key"]["source"] != "saved" {
		t.Fatalf("after a restart: %v", s)
	}

	r.stop()
	r.env["MARQUEE_RESCAN_INTERVAL"] = "3m"
	r.start()
	if s := r.setting("rescan_interval"); s["value"] != "3m" || s["source"] != "env" || s["envVar"] != "MARQUEE_RESCAN_INTERVAL" {
		t.Errorf("an environment variable beats a saved value: %v", s)
	}
	if v := r.save(`{"rescan_interval":"1m"}`, 400); !strings.Contains(fmt.Sprint(v["error"]), "MARQUEE_RESCAN_INTERVAL") {
		t.Errorf("the refusal names the variable: %v", v)
	}
}

func TestSavedSecretsNeverAppearInResponsesErrorsOrLogs(t *testing.T) {
	parallelService(t)
	r := newSetRig(t, nil, nil, nil)
	secrets := []string{"omdb-SECRETsaved", "jf-SECRETsaved", "sf-SECRETsaved", "sf-SECRETrefused", "https://SECRETuser@subfit.example.test"}
	var seen []string
	seen = append(seen, string(r.call("PATCH", "/api/settings", `{"omdb_key":"omdb-SECRETsaved","jellyfin_key":"jf-SECRETsaved","subfit_token":"sf-SECRETsaved"}`).body))
	seen = append(seen, string(r.call("GET", "/api/settings", "").body))
	seen = append(seen, string(r.call("PATCH", "/api/settings", `{"subfit_token":"sf-SECRETrefused","subfit_url":"https://SECRETuser@subfit.example.test","rescan_interval":"bogus"}`).body))
	seen = append(seen, string(r.call("PATCH", "/api/settings", `{"subfit_url":"ftp://SECRETuser@subfit.example.test"}`).body))
	if s := r.setting("jellyfin_key"); s["value"] != nil || s["set"] != true || s["source"] != "saved" {
		t.Errorf("jellyfin_key: %v", s)
	}
	r.stop()
	r.start()
	seen = append(seen, string(r.call("GET", "/api/settings", "").body), r.logs.String())
	for _, text := range seen {
		for _, secret := range secrets {
			if strings.Contains(text, secret) {
				t.Errorf("%q leaks %q", text, secret)
			}
		}
	}
	noSecrets(t, "the logs", r.logs.String())
}

func TestASavedDefaultProfileIsUsedByTheNextSearch(t *testing.T) {
	parallelService(t)
	r := newSetRig(t, map[string]any{
		"profiles": map[string]any{
			"low":  map[string]any{"qualities": []string{"WEBDL-720p"}},
			"high": map[string]any{"qualities": []string{"WEBDL-1080p", "WEBDL-720p"}},
		},
		"default_movie_profile":  "low",
		"default_series_profile": "low",
	}, nil, nil)
	url := r.cdn.Add("dune.mkv", debridfake.File{Data: debridfake.MKV(100 << 10)})
	r.aio.Answer("movie", duneID, results(listed{name: "Dune.2021.1080p.WEB-DL.mkv", size: 300 << 20, url: url}))
	if cands, _ := r.releases("/api/titles/movie-438631/releases"); len(cands) != 0 {
		t.Fatalf("the low profile takes no 1080p: %v", cands)
	}
	if v := r.save(`{"default_movie_profile":"nope"}`, 400); !slices.Equal(failedKeys(v), []string{"default_movie_profile"}) {
		t.Errorf("an unknown profile: %v", v)
	}
	r.save(`{"default_movie_profile":"high"}`, 200)
	if cands, _ := r.releases("/api/titles/movie-438631/releases"); len(cands) != 1 {
		t.Errorf("the next search uses the saved profile: %v", cands)
	}
	if v := r.mustCall("GET", "/api/profiles", "", 200); v["defaultMovieProfile"] != "high" || v["defaultSeriesProfile"] != "low" {
		t.Errorf("profiles: %v", v)
	}
}

func TestLeavingDryRunFromTheSettingsStartsDownloadingWithoutARestart(t *testing.T) {
	parallelService(t)
	r := newSetRig(t, map[string]any{"dry_run": true}, nil, nil)
	url := r.cdn.Add("ep.mkv", debridfake.File{Data: debridfake.MKV(epSize)})
	r.aio.Answer("series", ep1ID, results(listed{name: ep1Name, size: epSize, url: url, season: 1, ep: 1}))
	r.mustCall("POST", "/api/titles", seriesBody, 201)
	r.step()
	if len(r.entries("would_grab")) != 1 || len(r.downloads()) != 0 {
		t.Fatalf("a dry-run only says what it would grab: %v", r.history())
	}
	if r.mustCall("GET", "/api/health", "", 200)["dryRun"] != true {
		t.Fatal("health does not say dry-run")
	}

	r.save(`{"dry_run":false}`, 200)
	if r.mustCall("GET", "/api/health", "", 200)["dryRun"] != false {
		t.Error("health still says dry-run")
	}
	r.advance(time.Minute)
	r.step()
	waitFor(t, "the import", 20*time.Second, func() bool { return len(r.entries("imported")) == 1 })

	r.save(`{"dry_run":true}`, 200)
	if reply := r.call("POST", "/api/titles/series-1408/releases/x/grab", `{"episode":"s01e02"}`); reply.status != 409 {
		t.Errorf("a grab in dry-run: %d %s", reply.status, reply.body)
	}
}

func TestASavedSubfitAddressReceivesTheNextImport(t *testing.T) {
	parallelService(t)
	f := newSubfit(t)
	r := newSetRig(t, nil, nil, nil)
	url := r.cdn.Add("ep.mkv", debridfake.File{Data: debridfake.MKV(epSize)})
	r.aio.Answer("series", ep1ID, results(listed{name: ep1Name, size: epSize, url: url, season: 1, ep: 1}))
	if slices.Contains(healthIDs(r.realSvc), "subfit") {
		t.Fatal("subfit is on Health without an address")
	}
	v := r.save(fmt.Sprintf(`{"subfit_url":%q}`, f.URL), 200)
	if c := savedCheck(v, "subfit"); c == nil || c["status"] != "ok" {
		t.Errorf("the save carries subfit's check: %v", v["checks"])
	}
	r.mustCall("POST", "/api/titles", seriesBody, 201)
	r.step()
	waitFor(t, "the import", 20*time.Second, func() bool { return len(r.entries("imported")) == 1 })
	if got := hooks(t, f, 1); len(got) != 1 || !strings.HasPrefix(got[0], "import series ") {
		t.Errorf("webhooks %q", got)
	}
}

func TestASavedSubfitTokenOpensTheFileIdentityLookup(t *testing.T) {
	parallelService(t)
	r := newSetRig(t, nil, nil, nil)
	path := "/api/files/identity?library=movies&path=x"
	if status, _, _ := getWith(t, r.client, r.base+path, "lookup-SECRETtoken"); status != 401 {
		t.Fatalf("before the token is saved: %d", status)
	}
	r.save(`{"subfit_token":"lookup-SECRETtoken"}`, 200)
	if status, _, _ := getWith(t, r.client, r.base+path, "lookup-SECRETtoken"); status == 401 {
		t.Error("the saved lookup token is refused")
	}
	if status, _, _ := getWith(t, r.client, r.base+"/api/health", "lookup-SECRETtoken"); status != 401 {
		t.Errorf("the lookup token opens only the lookup: %d", status)
	}
}
