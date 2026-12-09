// Package settings holds the live configuration: the precedence of
// environment, saved values, file and default, saving through the API, and
// telling the running service what changed.
package settings

import (
	"context"
	"encoding/json"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"

	"github.com/davepintodev/marquee/internal/aiostreams"
	"github.com/davepintodev/marquee/internal/config"
)

// Store keeps the saved values.
type Store interface {
	Settings(ctx context.Context) (map[string]string, error)
	SaveSettings(ctx context.Context, set map[string]string, drop []string) error
	SavedProfiles(ctx context.Context) (map[string]config.Profile, error)
	SaveProfile(ctx context.Context, name string, p config.Profile) error
	DeleteProfile(ctx context.Context, name string) error
	// ProfileTitles counts titles by the profile they name, movies and series
	// apart; the empty name counts those that name none.
	ProfileTitles(ctx context.Context) (movies, series map[string]int, err error)
}

// Failure is one setting a save refused, with a reason that never quotes a value.
type Failure struct {
	Key, Message string
}

// ValidationError is a save that was refused as a whole: nothing was stored.
type ValidationError struct {
	Failures []Failure
}

func (e *ValidationError) Error() string {
	parts := make([]string, 0, len(e.Failures))
	for _, f := range e.Failures {
		if f.Key == "" {
			parts = append(parts, f.Message)
			continue
		}
		parts = append(parts, f.Key+" "+f.Message)
	}
	return strings.Join(parts, "; ")
}

// Entry is one setting as the API lists it. Value is nil for a secret and
// for a setting that is not set and has no default.
type Entry struct {
	Key, Label, Group string
	Type              config.Type
	Secret            bool
	Value             any
	Set               bool
	Source            config.Source
	EnvVar            string
	Editable          bool
	Clearable         bool
}

var rules = map[string]func(string) string{
	"aiostreams_manifest_url": func(raw string) string {
		if aiostreams.CheckManifest(config.Secret(raw)) != nil {
			return aiostreams.ErrManifest.Error()
		}
		return ""
	},
}

// Manager serves the live configuration. Config is safe to call from any goroutine.
type Manager struct {
	base  config.Base
	store Store

	mu sync.Mutex // serialises saves and the hooks they run
	// profileMu is held shared by a title write that names a profile, and
	// exclusively by a delete from its check to its end, so a title cannot
	// take a profile that is being deleted.
	profileMu sync.RWMutex
	state     atomic.Pointer[state]
	hooks     []func(old, now config.Config)
}

type state struct {
	cfg      config.Config
	saved    map[string]string
	profiles map[string]config.Profile
}

func (m *Manager) resolve(saved map[string]string, profiles map[string]config.Profile) (config.Config, error) {
	return m.base.WithSavedProfiles(profiles).Resolve(saved)
}

// New reads the saved values and resolves the configuration from them.
func New(ctx context.Context, base config.Base, store Store) (*Manager, error) {
	saved, err := store.Settings(ctx)
	if err != nil {
		return nil, err
	}
	profiles, err := store.SavedProfiles(ctx)
	if err != nil {
		return nil, err
	}
	m := &Manager{base: base, store: store}
	cfg, err := m.resolve(saved, profiles)
	if err != nil {
		return nil, err
	}
	m.state.Store(&state{cfg: cfg, saved: saved, profiles: profiles})
	return m, nil
}

// Config is the configuration as it stands now.
func (m *Manager) Config() config.Config { return m.state.Load().cfg }

// OnChange registers a function run after every save that succeeds, with
// the configuration before and after, while saves wait. Register before serving.
func (m *Manager) OnChange(f func(old, now config.Config)) { m.hooks = append(m.hooks, f) }

// List returns every setting with its value and source.
func (m *Manager) List() []Entry {
	st := m.state.Load()
	out := []Entry{}
	for _, r := range m.base.Inspect(st.saved) {
		d := r.Def
		e := Entry{
			Key: d.Key, Label: d.Label, Group: d.Group, Type: d.Type, Secret: d.Secret,
			Set: r.Set, Source: r.Source, Editable: d.Editable && !r.EnvLocked(), Clearable: d.Clearable,
		}
		if r.EnvLocked() {
			e.EnvVar = d.Env
		}
		if !d.Secret && r.Raw != "" {
			e.Value = typed(d, r.Raw)
		}
		out = append(out, e)
	}
	return out
}

// MarshalJSON is the setting as the API shows it.
func (e Entry) MarshalJSON() ([]byte, error) {
	out := struct {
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
	}{e.Key, e.Label, e.Group, e.Type, e.Secret, e.Value, e.Set, e.Source, nil, e.Editable, e.Clearable}
	if e.EnvVar != "" {
		out.EnvVar = &e.EnvVar
	}
	return json.Marshal(out)
}

func typed(d config.Def, raw string) any {
	switch d.Type {
	case config.TypeInteger:
		n, _ := strconv.Atoi(raw)
		return n
	case config.TypeBoolean:
		b, _ := strconv.ParseBool(raw)
		return b
	}
	return raw
}

// Save stores the changes all together or not at all. A value of nil
// reverts the setting to its file or default value, an empty string clears
// an optional one, and anything else sets it. The values come from decoded
// JSON: string, json.Number, bool or nil. A refusal is a *ValidationError.
func (m *Manager) Save(ctx context.Context, patch map[string]any) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	st := m.state.Load()
	resolved := map[string]config.Resolved{}
	for _, r := range m.base.Inspect(st.saved) {
		resolved[r.Def.Key] = r
	}

	var fails []Failure
	set := map[string]string{}
	var drop []string
	keys := make([]string, 0, len(patch))
	for k := range patch {
		keys = append(keys, k)
	}
	order := func(k string) int {
		for i, d := range config.Defs {
			if d.Key == k {
				return i
			}
		}
		return len(config.Defs)
	}
	slices.SortFunc(keys, func(a, b string) int {
		if c := order(a) - order(b); c != 0 {
			return c
		}
		return strings.Compare(a, b)
	})
	for _, k := range keys {
		r, ok := resolved[k]
		switch {
		case !ok:
			fails = append(fails, Failure{k, "is not a setting"})
			continue
		case !r.Def.Editable:
			fails = append(fails, Failure{k, "is set by the server and cannot be changed here"})
			continue
		case r.EnvLocked():
			fails = append(fails, Failure{k, "is set by the environment variable " + r.Def.Env + "; change it there"})
			continue
		}
		if patch[k] == nil {
			drop = append(drop, k)
			continue
		}
		raw, msg := m.parse(r.Def, patch[k], st.cfg.Profiles)
		if msg != "" {
			fails = append(fails, Failure{k, msg})
			continue
		}
		set[k] = raw
	}
	if len(fails) > 0 {
		return &ValidationError{Failures: fails}
	}

	next := make(map[string]string, len(st.saved)+len(set))
	for k, v := range st.saved {
		next[k] = v
	}
	for k, v := range set {
		next[k] = v
	}
	for _, k := range drop {
		delete(next, k)
	}
	cfg, err := m.resolve(next, st.profiles)
	if err != nil {
		return &ValidationError{Failures: []Failure{{Message: err.Error()}}}
	}
	if err := m.store.SaveSettings(ctx, set, drop); err != nil {
		return err
	}
	m.state.Store(&state{cfg: cfg, saved: next, profiles: st.profiles})
	for _, f := range m.hooks {
		f(st.cfg, cfg)
	}
	return nil
}

func (m *Manager) parse(d config.Def, v any, profiles map[string]config.Profile) (raw, msg string) {
	switch d.Type {
	case config.TypeBoolean:
		b, ok := v.(bool)
		if !ok {
			return "", "must be true or false"
		}
		return strconv.FormatBool(b), ""
	case config.TypeInteger:
		n, ok := v.(json.Number)
		i, err := n.Int64()
		if !ok || err != nil {
			return "", fmt.Sprintf("must be a whole number of at least %d", d.Min)
		}
		raw = strconv.FormatInt(i, 10)
	default:
		s, ok := v.(string)
		if !ok {
			return "", "must be a string"
		}
		raw = strings.TrimSpace(s)
	}
	if raw == "" {
		switch {
		case d.Clearable:
			return "", ""
		case d.Required:
			return "", "is needed to run marquee and cannot be cleared"
		}
		return "", "cannot be empty; revert it to use the file's or the default value"
	}
	if msg := d.Check(raw, profiles); msg != "" {
		return "", msg
	}
	if f := rules[d.Key]; f != nil {
		if msg := f(raw); msg != "" {
			return "", msg
		}
	}
	return raw, ""
}
