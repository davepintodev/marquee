package httpapi

import (
	"errors"
	"fmt"
	"net/http"

	"github.com/davepintodev/marquee/internal/catalog"
	"github.com/davepintodev/marquee/internal/config"
	"github.com/davepintodev/marquee/internal/settings"
)

func (a *api) listProfiles(w http.ResponseWriter, r *http.Request) {
	view, err := a.profilesView(r)
	if err != nil {
		a.internal(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, view)
}

func (a *api) profilesView(r *http.Request) (settings.ProfilesView, error) {
	movies, series, err := a.Catalog.ProfileTitles(r.Context())
	if err != nil {
		return settings.ProfilesView{}, err
	}
	return settings.ViewProfiles(a.lv().Profiles, movies, series), nil
}

func (a *api) createProfile(w http.ResponseWriter, r *http.Request) {
	a.saveProfile(w, r, "", true)
}

func (a *api) updateProfile(w http.ResponseWriter, r *http.Request) {
	a.saveProfile(w, r, r.PathValue("name"), false)
}

func (a *api) saveProfile(w http.ResponseWriter, r *http.Request, pathName string, create bool) {
	if a.Settings == nil {
		fail(w, http.StatusNotImplemented, "settings are not available")
		return
	}
	name, p, err := settings.DecodeProfile(r.Body, create)
	if err == nil {
		if create {
			err = a.Settings.CreateProfile(r.Context(), name, p)
		} else {
			name = pathName
			err = a.Settings.UpdateProfile(r.Context(), name, p)
		}
	}
	if !a.profileOK(w, r, name, err) {
		return
	}
	view, err := a.profilesView(r)
	if err != nil {
		a.internal(w, r, err)
		return
	}
	status := http.StatusOK
	if create {
		status = http.StatusCreated
	}
	for _, p := range view.Profiles {
		if p.Name == name {
			writeJSON(w, status, p)
			return
		}
	}
	a.internal(w, r, errors.New("a saved profile is missing from the list"))
}

func (a *api) deleteProfile(w http.ResponseWriter, r *http.Request) {
	if a.Settings == nil {
		fail(w, http.StatusNotImplemented, "settings are not available")
		return
	}
	name := r.PathValue("name")
	if a.profileOK(w, r, name, a.Settings.DeleteProfile(r.Context(), name)) {
		w.WriteHeader(http.StatusNoContent)
	}
}

func (a *api) holdProfiles() (release func()) {
	if a.Settings == nil {
		return func() {}
	}
	return a.Settings.HoldProfiles()
}

func (a *api) profileOK(w http.ResponseWriter, r *http.Request, name string, err error) bool {
	var invalid *settings.ValidationError
	var conflict *settings.ProfileConflict
	switch {
	case err == nil:
		return true
	case errors.As(err, &invalid):
		fails := make([]failureJSON, 0, len(invalid.Failures))
		for _, f := range invalid.Failures {
			fails = append(fails, failureJSON{f.Key, f.Message})
		}
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": invalid.Error(), "failures": fails})
	case errors.Is(err, settings.ErrProfileNotFound):
		fail(w, http.StatusNotFound, "no such profile")
	case errors.Is(err, settings.ErrProfileExists):
		fail(w, http.StatusConflict, fmt.Sprintf("a profile named %q already exists; edit it instead", name))
	case errors.As(err, &conflict):
		fail(w, http.StatusConflict, conflict.Reason)
	default:
		a.internal(w, r, err)
	}
	return false
}

// profileFor is the profile a title is judged by and the name the owner
// chose for it, empty when it uses the default of its kind. A stored name
// the config no longer defines is judged by that default and counts as
// not chosen, with a warning.
func (a *api) profileFor(t catalog.Title) (config.Profile, string) {
	p, name, fellBack := a.lv().Profiles.Resolve(t.Kind, t.Profile)
	if fellBack {
		a.Log.Warn("a title names a profile the config does not define; using the default", "title", t.ID, "profile", t.Profile, "default", name)
		return p, ""
	}
	return p, t.Profile
}

func (a *api) knownProfile(name string) bool {
	_, ok := a.lv().Profiles.Profiles[name]
	return ok
}

func nonNil(xs []string) []string {
	if xs == nil {
		return []string{}
	}
	return xs
}
