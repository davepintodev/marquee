package fake

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"sync"

	"github.com/davepintodev/marquee/internal/config"
	"github.com/davepintodev/marquee/internal/settings"
)

type settingsFixture struct {
	Env  map[string]string `json:"env"`
	File map[string]string `json:"file"`
}

// memoryStore keeps the saved settings for as long as the fake runs.
type memoryStore struct {
	mu    sync.Mutex
	saved map[string]string
}

func (m *memoryStore) Settings(context.Context) (map[string]string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := make(map[string]string, len(m.saved))
	for k, v := range m.saved {
		out[k] = v
	}
	return out, nil
}

func (m *memoryStore) SaveSettings(_ context.Context, set map[string]string, drop []string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	for k, v := range set {
		m.saved[k] = v
	}
	for _, k := range drop {
		delete(m.saved, k)
	}
	return nil
}

func newSettings() *settings.Manager {
	var fx settingsFixture
	load("settings.json", &fx)
	m, err := settings.New(context.Background(), config.NewBase(fx.Env, fx.File, fakeProfiles()), &memoryStore{saved: map[string]string{}}, settings.Options{})
	if err != nil {
		panic("fixtures/settings.json: " + err.Error())
	}
	return m
}

type settingOut struct {
	Key       string        `json:"key"`
	Label     string        `json:"label"`
	Group     string        `json:"group"`
	Type      config.Type   `json:"type"`
	Secret    bool          `json:"secret"`
	Value     any           `json:"value"`
	Set       bool          `json:"set"`
	Source    config.Source `json:"source"`
	EnvVar    *string       `json:"envVar"`
	Editable  bool          `json:"editable"`
	Clearable bool          `json:"clearable"`
}

func (f *Fake) settingsOut() []settingOut {
	out := []settingOut{}
	for _, e := range f.settings.List() {
		s := settingOut{
			Key: e.Key, Label: e.Label, Group: e.Group, Type: e.Type, Secret: e.Secret, Value: e.Value,
			Set: e.Set, Source: e.Source, Editable: e.Editable, Clearable: e.Clearable,
		}
		if e.EnvVar != "" {
			s.EnvVar = &e.EnvVar
		}
		out = append(out, s)
	}
	return out
}

func (f *Fake) getSettings(w http.ResponseWriter, _ *http.Request) {
	write(w, http.StatusOK, map[string]any{"settings": f.settingsOut()})
}

// checkOf maps a saved key to the Health check of the service it belongs to
// and the setting that switches that service on.
var checkOf = map[string][2]string{
	"aiostreams_manifest_url": {"aiostreams", "aiostreams_manifest_url"}, "tmdb_key": {"tmdb", "tmdb_key"},
	"torbox_api_key": {"torbox", "torbox_api_key"}, "jellyfin_url": {"jellyfin", "jellyfin_url"},
	"jellyfin_key": {"jellyfin", "jellyfin_url"}, "subfit_url": {"subfit", "subfit_url"},
}

func (f *Fake) patchSettings(w http.ResponseWriter, r *http.Request) {
	dec := json.NewDecoder(r.Body)
	dec.UseNumber()
	var patch map[string]any
	if err := dec.Decode(&patch); err != nil || len(patch) == 0 {
		fail(w, http.StatusBadRequest, "send a JSON object with at least one setting to change")
		return
	}
	err := f.settings.Save(r.Context(), patch)
	var invalid *settings.ValidationError
	if errors.As(err, &invalid) {
		fails := []map[string]string{}
		for _, x := range invalid.Failures {
			fails = append(fails, map[string]string{"key": x.Key, "message": x.Message})
		}
		write(w, http.StatusBadRequest, map[string]any{"error": invalid.Error(), "failures": fails})
		return
	}
	if err != nil {
		fail(w, http.StatusInternalServerError, "something went wrong inside marquee")
		return
	}
	on := map[string]bool{}
	for _, e := range f.settings.List() {
		on[e.Key] = e.Set
	}
	var health struct {
		Checks []json.RawMessage `json:"checks"`
	}
	_ = json.Unmarshal(f.health, &health)
	want := map[string]bool{}
	for k := range patch {
		if c, ok := checkOf[k]; ok {
			want[c[0]] = on[c[1]]
		}
	}
	checks := []json.RawMessage{}
	for _, c := range health.Checks {
		var id struct {
			ID string `json:"id"`
		}
		if json.Unmarshal(bytes.TrimSpace(c), &id) == nil && want[id.ID] {
			checks = append(checks, c)
		}
	}
	write(w, http.StatusOK, map[string]any{"settings": f.settingsOut(), "checks": checks})
}
