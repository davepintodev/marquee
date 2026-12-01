package fake

import (
	"errors"
	"fmt"
	"net/http"

	"github.com/davepintodev/marquee/internal/settings"
)

// openProfile is the profile of the fixtures that keeps the releases the
// default profile rejects.
const openProfile = "everything"

func (f *Fake) knownProfile(name string) bool {
	_, ok := f.settings.Config().Profiles[name]
	return ok
}

// profileTitles counts the titles in the library by the profile they name.
func (f *Fake) profileTitles() (movies, series map[string]int) {
	movies, series = map[string]int{}, map[string]int{}
	for _, t := range f.titles {
		if !t.InLibrary {
			continue
		}
		if t.Kind == "series" {
			series[t.profile]++
		} else {
			movies[t.profile]++
		}
	}
	return movies, series
}

func (f *Fake) profilesView() settings.ProfilesView {
	movies, series := f.profileTitles()
	return settings.ViewProfiles(f.settings.Config().ProfileSet(), movies, series)
}

func (f *Fake) listProfiles(w http.ResponseWriter, _ *http.Request) {
	write(w, http.StatusOK, f.profilesView())
}

func (f *Fake) createProfile(w http.ResponseWriter, r *http.Request) {
	f.saveProfile(w, r, "", true)
}

func (f *Fake) updateProfile(w http.ResponseWriter, r *http.Request) {
	f.saveProfile(w, r, r.PathValue("name"), false)
}

func (f *Fake) saveProfile(w http.ResponseWriter, r *http.Request, pathName string, create bool) {
	name, p, err := settings.DecodeProfile(r.Body, create)
	if err == nil {
		if create {
			err = f.settings.CreateProfile(r.Context(), name, p)
		} else {
			name = pathName
			err = f.settings.UpdateProfile(r.Context(), name, p)
		}
	}
	if !profileFailed(w, name, err) {
		return
	}
	status := http.StatusOK
	if create {
		status = http.StatusCreated
	}
	for _, v := range f.profilesView().Profiles {
		if v.Name == name {
			write(w, status, v)
			return
		}
	}
}

func (f *Fake) deleteProfile(w http.ResponseWriter, r *http.Request) {
	if profileFailed(w, r.PathValue("name"), f.settings.DeleteProfile(r.Context(), r.PathValue("name"))) {
		w.WriteHeader(http.StatusNoContent)
	}
}

func profileFailed(w http.ResponseWriter, name string, err error) bool {
	var invalid *settings.ValidationError
	var conflict *settings.ProfileConflict
	switch {
	case err == nil:
		return true
	case errors.As(err, &invalid):
		fails := []map[string]string{}
		for _, x := range invalid.Failures {
			fails = append(fails, map[string]string{"key": x.Key, "message": x.Message})
		}
		write(w, http.StatusBadRequest, map[string]any{"error": invalid.Error(), "failures": fails})
	case errors.Is(err, settings.ErrProfileNotFound):
		fail(w, http.StatusNotFound, "no such profile")
	case errors.Is(err, settings.ErrProfileExists):
		fail(w, http.StatusConflict, fmt.Sprintf("a profile named %q already exists; edit it instead", name))
	case errors.As(err, &conflict):
		fail(w, http.StatusConflict, conflict.Reason)
	default:
		fail(w, http.StatusInternalServerError, "something went wrong inside marquee")
	}
	return false
}
