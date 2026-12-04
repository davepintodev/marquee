package config

import (
	"bytes"
	"encoding/json"
	"fmt"
	"slices"
	"sort"
	"strings"
	"unicode"
	"unicode/utf8"
)

// Profile is a named quality and format rule set. A release whose quality
// is not in Qualities, or that carries a Reject tag, is never downloaded
// automatically; Qualities is also the preference order, best first, and
// Prefer ranks releases within one quality.
//
// AudioLanguages are ISO 639-1 codes with an optional region; a release
// must carry one of them, and none set means English. SubtitleLanguages,
// best first, only rank: a release with one of them beats an otherwise
// equal one, and none set means no preference.
//
// RejectUpscaled and RejectRegraded drop the releases AIOStreams marks as
// upscaled or regraded.
type Profile struct {
	Qualities         []string   `json:"qualities"`
	Reject            []string   `json:"reject"`
	Prefer            []string   `json:"prefer"`
	SizeLimits        SizeLimits `json:"size_limits"`
	AudioLanguages    []string   `json:"audio_languages"`
	SubtitleLanguages []string   `json:"subtitle_languages"`
	RejectUpscaled    bool       `json:"reject_upscaled"`
	RejectRegraded    bool       `json:"reject_regraded"`
}

// UnmarshalJSON reads a profile from the config file or the database. One
// that predates reject_upscaled rejects upscaled releases, the default.
func (p *Profile) UnmarshalJSON(b []byte) error {
	type plain Profile
	v := plain{RejectUpscaled: true}
	dec := json.NewDecoder(bytes.NewReader(b))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&v); err != nil {
		return err
	}
	*p = Profile(v)
	return nil
}

// SizeLimits bounds a release's size in MiB; zero means no limit.
type SizeLimits struct {
	MinMB int64 `json:"min_mb"`
	MaxMB int64 `json:"max_mb"`
}

// DefaultProfileName is the built-in profile's name and the default of
// both default_movie_profile and default_series_profile.
const DefaultProfileName = "default"

var qualityTiers = []string{
	"Remux-2160p", "Bluray-2160p", "WEBDL-2160p", "WEBRip-2160p", "HDTV-2160p",
	"Remux-1080p", "Bluray-1080p", "WEBDL-1080p", "WEBRip-1080p", "HDTV-1080p",
	"Bluray-720p", "WEBDL-720p", "WEBRip-720p", "HDTV-720p",
	"Bluray-576p", "Bluray-480p", "WEBDL-480p", "WEBRip-480p",
	"DVD", "SDTV", "CAM", "TELESYNC", "TELECINE", "DVDSCR", "Unknown",
}

// The format tags a profile may reject or prefer.
const (
	TagTrueHD    = "truehd"
	TagDTSHD     = "dts-hd"
	TagDTSX      = "dts-x"
	TagDDPAtmos  = "dd+-atmos"
	TagDDP       = "dd+"
	TagDTS       = "dts"
	TagDD        = "dd"
	TagAAC       = "aac"
	TagFLAC      = "flac"
	TagOpus      = "opus"
	TagDVP7      = "dv-p7"
	TagDV        = "dv"
	TagHDR10Plus = "hdr10+"
	TagHDR10     = "hdr10"
	TagHDR       = "hdr"
	TagAV1       = "av1"
	TagHEVC      = "hevc"
	TagAVC       = "avc"
)

var formatTags = []string{
	TagTrueHD, TagDTSHD, TagDTSX, TagDDPAtmos, TagDDP, TagDTS, TagDD, TagAAC, TagFLAC, TagOpus,
	TagDVP7, TagDV, TagHDR10Plus, TagHDR10, TagHDR, TagAV1, TagHEVC, TagAVC,
}

// QualityTiers lists the canonical quality names a profile may use.
func QualityTiers() []string { return slices.Clone(qualityTiers) }

// FormatTags lists the format tags a profile may use.
func FormatTags() []string { return slices.Clone(formatTags) }

// DefaultProfile is the built-in TV-safe profile used when the config
// defines none: no Remux or camera sources, and nothing an Android TV
// cannot direct-play.
func DefaultProfile() Profile {
	return Profile{
		Qualities: []string{
			"WEBDL-2160p", "WEBRip-2160p", "Bluray-2160p",
			"WEBDL-1080p", "WEBRip-1080p", "Bluray-1080p", "HDTV-1080p",
			"WEBDL-720p", "WEBRip-720p", "Bluray-720p", "HDTV-720p",
		},
		Reject:         []string{TagTrueHD, TagDTSHD, TagDTSX, TagDVP7},
		Prefer:         []string{TagDV, TagHDR10Plus, TagDDPAtmos, TagDDP, TagDTS, TagDD},
		RejectUpscaled: true,
	}
}

// ProfileProblem is one thing wrong with a profile. Field is the name in
// the config file, such as size_limits.min_mb.
type ProfileProblem struct {
	Field, Message string
}

// APIField is the field as the HTTP API names it, such as sizeLimits.minMb.
func (p ProfileProblem) APIField() string {
	parts := strings.Split(p.Field, ".")
	for i, part := range parts {
		words := strings.Split(part, "_")
		for j := 1; j < len(words); j++ {
			words[j] = strings.ToUpper(words[j][:1]) + words[j][1:]
		}
		parts[i] = strings.Join(words, "")
	}
	return strings.Join(parts, ".")
}

// maxProfileName bounds a profile's name so it stays readable and fits a URL.
const maxProfileName = 64

// CheckProfileName says what is wrong with a name given to a profile
// saved through the API; the empty string means it is fine.
func CheckProfileName(name string) string {
	switch {
	case strings.TrimSpace(name) == "":
		return "needs a name"
	case name != strings.TrimSpace(name):
		return "must not start or end with a space"
	case utf8.RuneCountInString(name) > maxProfileName:
		return fmt.Sprintf("must be at most %d characters", maxProfileName)
	case strings.ContainsFunc(name, func(r rune) bool { return r == '/' || unicode.IsControl(r) }):
		return "must not contain a slash or a control character"
	}
	return ""
}

// Normalize returns the profile with its language codes in canonical form
// and without repeats, or everything that is wrong with it.
func (p Profile) Normalize() (Profile, []ProfileProblem) {
	var out []ProfileProblem
	add := func(field, format string, args ...any) {
		out = append(out, ProfileProblem{field, fmt.Sprintf(format, args...)})
	}
	if len(p.Qualities) == 0 {
		add("qualities", "needs at least one quality")
	}
	for _, q := range p.Qualities {
		if !slices.Contains(qualityTiers, q) {
			add("qualities", "unknown quality %q (one of %s)", q, strings.Join(qualityTiers, ", "))
		}
	}
	for _, list := range []struct {
		field string
		tags  []string
	}{{"reject", p.Reject}, {"prefer", p.Prefer}} {
		for _, t := range list.tags {
			if !slices.Contains(formatTags, t) {
				add(list.field, "unknown tag %q (one of %s)", t, strings.Join(formatTags, ", "))
			}
		}
	}
	l := p.SizeLimits
	switch {
	case l.MinMB < 0:
		add("size_limits.min_mb", "must not be negative")
	case l.MaxMB < 0:
		add("size_limits.max_mb", "must not be negative")
	case l.MinMB > 0 && l.MaxMB > 0 && l.MinMB > l.MaxMB:
		add("size_limits", "min_mb (%d) is above max_mb (%d)", l.MinMB, l.MaxMB)
	}
	var err error
	if p.AudioLanguages, err = normalizeLanguages(p.AudioLanguages); err != nil {
		add("audio_languages", "%s", err)
	}
	if p.SubtitleLanguages, err = normalizeLanguages(p.SubtitleLanguages); err != nil {
		add("subtitle_languages", "%s", err)
	}
	return p, out
}

func resolveProfiles(c *Config, movie, series string) error {
	names := make([]string, 0, len(c.Profiles))
	for n := range c.Profiles {
		names = append(names, n)
	}
	sort.Strings(names)
	for _, n := range names {
		if n == "" {
			return fmt.Errorf("profiles: a profile needs a non-empty name")
		}
		p, problems := c.Profiles[n].Normalize()
		if len(problems) > 0 {
			return fmt.Errorf("profiles.%s.%s: %s", n, problems[0].Field, problems[0].Message)
		}
		c.Profiles[n] = p
	}
	for _, d := range []struct {
		env, key, value string
		dst             *string
	}{
		{"MARQUEE_DEFAULT_MOVIE_PROFILE", "default_movie_profile", movie, &c.DefaultMovieProfile},
		{"MARQUEE_DEFAULT_SERIES_PROFILE", "default_series_profile", series, &c.DefaultSeriesProfile},
	} {
		v := d.value
		if v == "" {
			v = DefaultProfileName
		}
		if _, ok := c.Profiles[v]; !ok {
			return fmt.Errorf("%s (%s in the config file): profile %q is not defined in profiles", d.env, d.key, v)
		}
		*d.dst = v
	}
	return nil
}

// ProfileSet is the profiles a running marquee knows and which one each
// kind of title uses when it names none.
type ProfileSet struct {
	Profiles map[string]Profile
	// Sources says where each profile comes from; a name missing from it is built in.
	Sources       map[string]Source
	DefaultMovie  string
	DefaultSeries string
}

// ProfileSet returns the profiles the config defines.
func (c Config) ProfileSet() ProfileSet {
	return ProfileSet{Profiles: c.Profiles, Sources: c.ProfileSources, DefaultMovie: c.DefaultMovieProfile, DefaultSeries: c.DefaultSeriesProfile}
}

// Names lists the profile names in alphabetical order.
func (s ProfileSet) Names() []string {
	names := make([]string, 0, len(s.Profiles))
	for n := range s.Profiles {
		names = append(names, n)
	}
	sort.Strings(names)
	return names
}

// Default is the name of the profile a title of this kind uses when it
// names none.
func (s ProfileSet) Default(kind string) string {
	name := s.DefaultMovie
	if kind == "series" {
		name = s.DefaultSeries
	}
	if name == "" {
		return DefaultProfileName
	}
	return name
}

// Resolve returns the profile a title of this kind is judged by, and its
// name. An empty name means the kind's default; a name the config no
// longer defines also gets the default, and fellBack says so, so the
// caller can warn.
func (s ProfileSet) Resolve(kind, name string) (p Profile, resolved string, fellBack bool) {
	if name != "" {
		if p, ok := s.Profiles[name]; ok {
			return p, name, false
		}
		fellBack = true
	}
	resolved = s.Default(kind)
	if p, ok := s.Profiles[resolved]; ok {
		return p, resolved, fellBack
	}
	return DefaultProfile(), DefaultProfileName, fellBack
}

// Usage counts the titles that use each profile, given how many titles of
// each kind name each profile (the empty name is a title that names none).
// A title takes the default of its kind when it names none, or names one
// that is gone.
func (s ProfileSet) Usage(movies, series map[string]int) map[string]int {
	out := map[string]int{}
	for kind, counts := range map[string]map[string]int{"movie": movies, "series": series} {
		for name, n := range counts {
			_, resolved, _ := s.Resolve(kind, name)
			out[resolved] += n
		}
	}
	return out
}
