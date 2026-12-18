package settings_test

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/davepintodev/marquee/internal/config"
	"github.com/davepintodev/marquee/internal/settings"
)

type memStore struct {
	saved    map[string]string
	profiles map[string]config.Profile
	titles   map[string]int
	fail     error
}

func (m *memStore) SavedProfiles(context.Context) (map[string]config.Profile, error) {
	out := map[string]config.Profile{}
	for k, v := range m.profiles {
		out[k] = v
	}
	return out, nil
}

func (m *memStore) SaveProfile(_ context.Context, name string, p config.Profile) error {
	if m.fail != nil {
		return m.fail
	}
	if m.profiles == nil {
		m.profiles = map[string]config.Profile{}
	}
	m.profiles[name] = p
	return nil
}

func (m *memStore) DeleteProfile(_ context.Context, name string) error {
	if m.fail != nil {
		return m.fail
	}
	delete(m.profiles, name)
	return nil
}

func (m *memStore) ProfileTitles(context.Context) (movies, series map[string]int, err error) {
	return m.titles, nil, nil
}

func (m *memStore) Settings(context.Context) (map[string]string, error) { return m.saved, nil }

func (m *memStore) SaveSettings(_ context.Context, set map[string]string, drop []string) error {
	if m.fail != nil {
		return m.fail
	}
	for k, v := range set {
		m.saved[k] = v
	}
	for _, k := range drop {
		delete(m.saved, k)
	}
	return nil
}

func newManager(t *testing.T, store *memStore) *settings.Manager {
	t.Helper()
	file := map[string]string{
		"aiostreams_manifest_url": "http://aio.example.test/stremio/u/p/manifest.json", "tmdb_key": "k",
		"movies_path": "/m", "series_path": "/s", "temp_path": "/t", "data_dir": "/d",
	}
	m, err := settings.New(context.Background(), config.NewBase(nil, file, nil), store)
	if err != nil {
		t.Fatal(err)
	}
	return m
}

func patch(t *testing.T, body string) map[string]any {
	t.Helper()
	dec := json.NewDecoder(strings.NewReader(body))
	dec.UseNumber()
	var p map[string]any
	if err := dec.Decode(&p); err != nil {
		t.Fatal(err)
	}
	return p
}

func TestASaveTellsTheHooksWhatChangedAndAFailedStoreChangesNothing(t *testing.T) {
	t.Parallel()
	store := &memStore{saved: map[string]string{}}
	m := newManager(t, store)
	var olds, news []time.Duration
	m.OnChange(func(old, now config.Config) {
		olds, news = append(olds, old.RescanInterval), append(news, now.RescanInterval)
	})

	if err := m.Save(context.Background(), patch(t, `{"rescan_interval":"5m"}`)); err != nil {
		t.Fatal(err)
	}
	if len(olds) != 1 || olds[0] != 30*time.Minute || news[0] != 5*time.Minute || m.Config().RescanInterval != 5*time.Minute {
		t.Errorf("hooks saw %v -> %v; config %v", olds, news, m.Config().RescanInterval)
	}

	store.fail = errors.New("disk full")
	if err := m.Save(context.Background(), patch(t, `{"rescan_interval":"9m"}`)); err == nil {
		t.Fatal("a failing store must fail the save")
	}
	if len(olds) != 1 || m.Config().RescanInterval != 5*time.Minute {
		t.Errorf("a failed save changed the running config or told a hook: %v %v", olds, m.Config().RescanInterval)
	}
}

func TestAnInvalidSaveListsEveryFailureInSettingOrderAndStoresNothing(t *testing.T) {
	t.Parallel()
	store := &memStore{saved: map[string]string{}}
	m := newManager(t, store)
	err := m.Save(context.Background(), patch(t, `{"torbox_max_active":0,"rescan_interval":"1m","omdb_key":3,"zzz":true}`))
	var invalid *settings.ValidationError
	if !errors.As(err, &invalid) {
		t.Fatalf("got %v", err)
	}
	var keys []string
	for _, f := range invalid.Failures {
		keys = append(keys, f.Key)
	}
	if got := strings.Join(keys, ","); got != "omdb_key,torbox_max_active,zzz" {
		t.Errorf("failures %s", got)
	}
	if len(store.saved) != 0 {
		t.Errorf("stored %v", store.saved)
	}
}

func TestAProfileSaveTellsTheHooksAndAFailedStoreChangesNothing(t *testing.T) {
	t.Parallel()
	store := &memStore{saved: map[string]string{}}
	m := newManager(t, store)
	var before, after []string
	m.OnChange(func(old, now config.Config) {
		before, after = nil, nil
		for n := range old.Profiles {
			before = append(before, n)
		}
		for n := range now.Profiles {
			after = append(after, n)
		}
	})
	ctx := context.Background()
	p := config.Profile{Qualities: []string{"WEBDL-1080p"}}
	store.fail = errors.New("disk full")
	if err := m.CreateProfile(ctx, "kept", p); err == nil {
		t.Fatal("the failed store is an error")
	}
	if _, ok := m.Config().Profiles["kept"]; ok || before != nil {
		t.Errorf("a failed save changed the live profiles or ran a hook: %v %v", m.Config().Profiles, before)
	}
	store.fail = nil
	if err := m.CreateProfile(ctx, "kept", p); err != nil {
		t.Fatal(err)
	}
	if len(before) != 1 || len(after) != 2 || m.Config().ProfileSources["kept"] != config.SourceSaved {
		t.Errorf("hook saw %v then %v; sources %v", before, after, m.Config().ProfileSources)
	}
	if err := m.CreateProfile(ctx, "kept", p); !errors.Is(err, settings.ErrProfileExists) {
		t.Errorf("a taken name: %v", err)
	}
	if err := m.UpdateProfile(ctx, "ghost", p); !errors.Is(err, settings.ErrProfileNotFound) {
		t.Errorf("an unknown name: %v", err)
	}
	store.fail = errors.New("disk full")
	if err := m.DeleteProfile(ctx, "kept"); err == nil {
		t.Fatal("the failed store is an error")
	}
	if _, ok := m.Config().Profiles["kept"]; !ok {
		t.Error("a failed delete removed the profile")
	}
}

func TestADeleteIsRefusedWhileATitleUsesTheProfileAndAllowedOnceNoneDoes(t *testing.T) {
	t.Parallel()
	store := &memStore{saved: map[string]string{}, titles: map[string]int{"kept": 1}}
	m := newManager(t, store)
	ctx := context.Background()
	if err := m.CreateProfile(ctx, "kept", config.Profile{Qualities: []string{"DVD"}}); err != nil {
		t.Fatal(err)
	}
	var conflict *settings.ProfileConflict
	if err := m.DeleteProfile(ctx, "kept"); !errors.As(err, &conflict) || !strings.Contains(conflict.Reason, "1 title") {
		t.Fatalf("in use: %v", err)
	}
	store.titles = nil
	if err := m.DeleteProfile(ctx, "kept"); err != nil {
		t.Fatal(err)
	}
	if err := m.DeleteProfile(ctx, "default"); !errors.As(err, &conflict) {
		t.Errorf("the built-in profile cannot be deleted: %v", err)
	}
}
