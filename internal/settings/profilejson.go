package settings

import (
	"encoding/json"
	"errors"
	"io"
	"strings"

	"github.com/davepintodev/marquee/internal/config"
)

// ProfileView is a profile as the API lists it.
type ProfileView struct {
	Name       string   `json:"name"`
	Qualities  []string `json:"qualities"`
	Reject     []string `json:"reject"`
	Prefer     []string `json:"prefer"`
	SizeLimits struct {
		MinMB int64 `json:"minMb"`
		MaxMB int64 `json:"maxMb"`
	} `json:"sizeLimits"`
	AudioLanguages    []string      `json:"audioLanguages"`
	SubtitleLanguages []string      `json:"subtitleLanguages"`
	RejectUpscaled    bool          `json:"rejectUpscaled"`
	RejectRegraded    bool          `json:"rejectRegraded"`
	Source            config.Source `json:"source"`
	IsDefault         bool          `json:"isDefault"`
	Titles            int           `json:"titles"`
}

// ProfilesView is the answer to listing profiles.
type ProfilesView struct {
	Profiles             []ProfileView `json:"profiles"`
	DefaultMovieProfile  string        `json:"defaultMovieProfile"`
	DefaultSeriesProfile string        `json:"defaultSeriesProfile"`
}

// ViewProfiles lists every profile of the set, alphabetically, with where
// it comes from and how many titles use it, given the counts of titles
// that name each profile (see config.ProfileSet.Usage).
func ViewProfiles(ps config.ProfileSet, movies, series map[string]int) ProfilesView {
	out := ProfilesView{
		Profiles:             []ProfileView{},
		DefaultMovieProfile:  ps.Default("movie"),
		DefaultSeriesProfile: ps.Default("series"),
	}
	usage := ps.Usage(movies, series)
	for _, name := range ps.Names() {
		p := ps.Profiles[name]
		v := ProfileView{
			Name: name, Qualities: nonNil(p.Qualities), Reject: nonNil(p.Reject), Prefer: nonNil(p.Prefer),
			AudioLanguages: nonNil(p.AudioLanguages), SubtitleLanguages: nonNil(p.SubtitleLanguages),
			RejectUpscaled: p.RejectUpscaled, RejectRegraded: p.RejectRegraded,
			Source: config.SourceDefault, IsDefault: name == out.DefaultMovieProfile || name == out.DefaultSeriesProfile,
			Titles: usage[name],
		}
		if src, ok := ps.Sources[name]; ok {
			v.Source = src
		}
		v.SizeLimits.MinMB, v.SizeLimits.MaxMB = p.SizeLimits.MinMB, p.SizeLimits.MaxMB
		out.Profiles = append(out.Profiles, v)
	}
	return out
}

func nonNil(xs []string) []string {
	if xs == nil {
		return []string{}
	}
	return xs
}

type profileFields struct {
	Qualities  []string `json:"qualities"`
	Reject     []string `json:"reject"`
	Prefer     []string `json:"prefer"`
	SizeLimits *struct {
		MinMB int64 `json:"minMb"`
		MaxMB int64 `json:"maxMb"`
	} `json:"sizeLimits"`
	AudioLanguages    []string `json:"audioLanguages"`
	SubtitleLanguages []string `json:"subtitleLanguages"`
	RejectUpscaled    *bool    `json:"rejectUpscaled"`
	RejectRegraded    *bool    `json:"rejectRegraded"`
}

type profileBody struct {
	Name string `json:"name"`
	profileFields
}

func (f profileFields) profile() config.Profile {
	p := config.Profile{
		Qualities: f.Qualities, Reject: f.Reject, Prefer: f.Prefer,
		AudioLanguages: f.AudioLanguages, SubtitleLanguages: f.SubtitleLanguages,
		RejectUpscaled: f.RejectUpscaled == nil || *f.RejectUpscaled,
		RejectRegraded: f.RejectRegraded != nil && *f.RejectRegraded,
	}
	if f.SizeLimits != nil {
		p.SizeLimits = config.SizeLimits{MinMB: f.SizeLimits.MinMB, MaxMB: f.SizeLimits.MaxMB}
	}
	return p
}

// DecodeProfile reads a profile from a request body. A body that is not a
// profile of the contract's shape is a *ValidationError naming the field.
// With named, the body also carries the profile's name, which is returned.
func DecodeProfile(r io.Reader, named bool) (name string, p config.Profile, err error) {
	dec := json.NewDecoder(io.LimitReader(r, 1<<20))
	dec.DisallowUnknownFields()
	var body profileBody
	var target any = &body.profileFields
	if named {
		target = &body
	}
	if err := dec.Decode(target); err != nil {
		return "", p, bodyFailure(err)
	}
	if _, err := dec.Token(); !errors.Is(err, io.EOF) {
		return "", p, &ValidationError{Failures: []Failure{{Message: "send one JSON object"}}}
	}
	return body.Name, body.profile(), nil
}

func bodyFailure(err error) *ValidationError {
	var typ *json.UnmarshalTypeError
	if errors.As(err, &typ) {
		return &ValidationError{Failures: []Failure{{Key: typ.Field, Message: "has the wrong type"}}}
	}
	if field, ok := strings.CutPrefix(err.Error(), "json: unknown field "); ok {
		return &ValidationError{Failures: []Failure{{Key: strings.Trim(field, `"`), Message: "is not a profile field"}}}
	}
	return &ValidationError{Failures: []Failure{{Message: "send a JSON object describing the profile"}}}
}
