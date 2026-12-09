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
	mu       sync.Mutex
	saved    map[string]string
	profiles map[string]config.Profile
	// titles counts the fake's titles by the profile they name; it is called
	// from a request, which already holds the fake's lock.
	titles func() (movies, series map[string]int)
}

func (m *memoryStore) SavedProfiles(context.Context) (map[string]config.Profile, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := make(map[string]config.Profile, len(m.profiles))
	for k, v := range m.profiles {
		out[k] = v
	}
	return out, nil
}

func (m *memoryStore) SaveProfile(_ context.Context, name string, p config.Profile) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.profiles[name] = p
	return nil
}

func (m *memoryStore) DeleteProfile(_ context.Context, name string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	delete(m.profiles, name)
	return nil
}

func (m *memoryStore) ProfileTitles(context.Context) (movies, series map[string]int, err error) {
	movies, series = m.titles()
	return movies, series, nil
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

func newSettings(titles func() (movies, series map[string]int)) *settings.Manager {
	var fx settingsFixture
	load("settings.json", &fx)
	var pf struct {
		File map[string]config.Profile `json:"file"`
	}
	load("profiles.json", &pf)
	store := &memoryStore{saved: map[string]string{}, profiles: map[string]config.Profile{}, titles: titles}
	m, err := settings.New(context.Background(), config.NewBase(fx.Env, fx.File, pf.File), store)
	if err != nil {
		panic("fixtures/settings.json: " + err.Error())
	}
	return m
}

func (f *Fake) getSettings(w http.ResponseWriter, _ *http.Request) {
	write(w, http.StatusOK, map[string]any{"settings": f.settings.List()})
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
		fail(w, http.StatusInternalServerError, "internal error: check the server log, then try again")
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
	write(w, http.StatusOK, map[string]any{"settings": f.settings.List(), "checks": checks})
}
