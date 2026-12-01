package settings

import (
	"context"
	"errors"
	"fmt"
	"maps"

	"github.com/davepintodev/marquee/internal/config"
)

var (
	// ErrProfileNotFound is a profile that no layer defines.
	ErrProfileNotFound = errors.New("no such profile")
	// ErrProfileExists is a new profile whose name a layer already uses.
	ErrProfileExists = errors.New("a profile of that name already exists")
)

// ProfileConflict is a delete refused because of how things stand; Reason
// says why in plain words.
type ProfileConflict struct{ Reason string }

func (e *ProfileConflict) Error() string { return e.Reason }

// CreateProfile saves a profile under a name no layer uses yet. A profile
// that fails the checks startup makes is a *ValidationError naming every
// failing field, and nothing is stored.
func (m *Manager) CreateProfile(ctx context.Context, name string, p config.Profile) error {
	return m.saveProfile(ctx, name, p, true)
}

// UpdateProfile saves a profile over the one of that name, from whatever
// layer it comes: a saved profile beats the file's and the built-in one.
func (m *Manager) UpdateProfile(ctx context.Context, name string, p config.Profile) error {
	return m.saveProfile(ctx, name, p, false)
}

func (m *Manager) saveProfile(ctx context.Context, name string, p config.Profile, create bool) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	st := m.state.Load()
	_, exists := st.cfg.Profiles[name]
	if !create && !exists {
		return ErrProfileNotFound
	}
	var fails []Failure
	if create {
		if msg := config.CheckProfileName(name); msg != "" {
			fails = append(fails, Failure{"name", msg})
		}
	}
	p, problems := p.Normalize()
	for _, pp := range problems {
		fails = append(fails, Failure{pp.APIField(), pp.Message})
	}
	if len(fails) > 0 {
		return &ValidationError{Failures: fails}
	}
	if create && exists {
		return ErrProfileExists
	}

	next := maps.Clone(st.profiles)
	if next == nil {
		next = map[string]config.Profile{}
	}
	next[name] = p
	cfg, err := m.resolve(st.saved, next)
	if err != nil {
		return &ValidationError{Failures: []Failure{{Message: err.Error()}}}
	}
	if err := m.store.SaveProfile(ctx, name, p); err != nil {
		return err
	}
	m.state.Store(&state{cfg: cfg, saved: st.saved, profiles: next})
	for _, f := range m.hooks {
		f(st.cfg, cfg)
	}
	return nil
}

// DeleteProfile removes a saved profile. A file or built-in profile of the
// same name, if there is one, applies again. Otherwise the profile must be
// no title's and no kind's default, or the refusal is a *ProfileConflict.
func (m *Manager) DeleteProfile(ctx context.Context, name string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	st := m.state.Load()
	if _, ok := st.cfg.Profiles[name]; !ok {
		return ErrProfileNotFound
	}
	if st.cfg.ProfileSources[name] != config.SourceSaved {
		if st.cfg.ProfileSources[name] == config.SourceFile {
			return &ProfileConflict{fmt.Sprintf("profile %q comes from the config file and can only be deleted there; edit it here to replace it", name)}
		}
		return &ProfileConflict{fmt.Sprintf("profile %q is the built-in profile and cannot be deleted; edit it here to replace it", name)}
	}
	m.profileMu.Lock()
	defer m.profileMu.Unlock()
	if !m.base.DefinesProfile(name) {
		if err := m.checkUnused(ctx, st.cfg, name); err != nil {
			return err
		}
	}

	next := maps.Clone(st.profiles)
	delete(next, name)
	cfg, err := m.resolve(st.saved, next)
	if err != nil {
		return err
	}
	if err := m.store.DeleteProfile(ctx, name); err != nil {
		return err
	}
	m.state.Store(&state{cfg: cfg, saved: st.saved, profiles: next})
	for _, f := range m.hooks {
		f(st.cfg, cfg)
	}
	return nil
}

// HoldProfiles stops a profile being deleted until the returned function is
// called. A title write that names a profile holds it from checking that the
// profile exists until the title is stored.
func (m *Manager) HoldProfiles() (release func()) {
	m.profileMu.RLock()
	return m.profileMu.RUnlock
}

func (m *Manager) checkUnused(ctx context.Context, cfg config.Config, name string) error {
	var kinds []string
	if cfg.DefaultMovieProfile == name {
		kinds = append(kinds, "movies")
	}
	if cfg.DefaultSeriesProfile == name {
		kinds = append(kinds, "series")
	}
	if len(kinds) > 0 {
		return &ProfileConflict{fmt.Sprintf("profile %q is the default profile for %s; choose another default first", name, joinWords(kinds))}
	}
	movies, series, err := m.store.ProfileTitles(ctx)
	if err != nil {
		return err
	}
	if n := movies[name] + series[name]; n > 0 {
		noun := "titles"
		if n == 1 {
			noun = "title"
		}
		return &ProfileConflict{fmt.Sprintf("profile %q is used by %d %s; give them another profile first", name, n, noun)}
	}
	return nil
}

func joinWords(w []string) string {
	if len(w) == 2 {
		return w[0] + " and " + w[1]
	}
	return w[0]
}
