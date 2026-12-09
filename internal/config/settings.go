package config

import (
	"errors"
	"fmt"
	"net/url"
	"strconv"
	"strings"
	"time"
)

// Source says which layer a setting's value comes from.
type Source string

const (
	SourceEnv     Source = "env"
	SourceSaved   Source = "saved"
	SourceFile    Source = "file"
	SourceDefault Source = "default"
)

// Type is how a setting's value is written and checked.
type Type string

const (
	TypeText     Type = "text"
	TypeURL      Type = "url"
	TypeDuration Type = "duration"
	TypeInteger  Type = "integer"
	TypeBoolean  Type = "boolean"
	TypeProfile  Type = "profile"
	TypePath     Type = "path"
)

// Def describes one setting: where it can be set and how it is checked.
// Key is the name in the config file and in the settings API.
type Def struct {
	Key, Env, Group, Label string
	Type                   Type
	// Secret values are never shown; only whether they are set.
	Secret bool
	// Editable settings can be saved through the API; the rest are read only.
	Editable bool
	// Required settings stop startup when empty and cannot be cleared.
	Required bool
	// Clearable settings can be saved empty, which turns their feature off.
	Clearable bool
	Default   string
	// Min is the smallest duration or integer accepted.
	Min int64
}

func (d Def) label(src Source) string {
	if src == SourceSaved {
		return d.Key + " (saved setting)"
	}
	return fmt.Sprintf("%s (%s in the config file)", d.Env, d.Key)
}

// The groups settings are listed under.
const (
	GroupSources     = "sources"
	GroupMediaServer = "media_server"
	GroupSubtitles   = "subtitles"
	GroupSchedule    = "schedule"
	GroupTorBox      = "torbox"
	GroupProfiles    = "profiles"
	GroupPaths       = "paths"
	GroupServer      = "server"
)

// Defs lists every setting, in the order the API shows them.
var Defs = []Def{
	{Key: "aiostreams_manifest_url", Env: "MARQUEE_AIOSTREAMS_MANIFEST_URL", Group: GroupSources, Label: "AIOStreams manifest URL", Type: TypeURL, Secret: true, Editable: true, Required: true},
	{Key: "tmdb_key", Env: "MARQUEE_TMDB_KEY", Group: GroupSources, Label: "TMDB API key", Type: TypeText, Secret: true, Editable: true, Required: true},
	{Key: "omdb_key", Env: "MARQUEE_OMDB_KEY", Group: GroupSources, Label: "OMDb key", Type: TypeText, Secret: true, Editable: true, Clearable: true},
	{Key: "jellyfin_url", Env: "MARQUEE_JELLYFIN_URL", Group: GroupMediaServer, Label: "Jellyfin URL", Type: TypeURL, Editable: true, Clearable: true},
	{Key: "jellyfin_key", Env: "MARQUEE_JELLYFIN_KEY", Group: GroupMediaServer, Label: "Jellyfin key", Type: TypeText, Secret: true, Editable: true, Clearable: true},
	{Key: "subfit_url", Env: "MARQUEE_SUBFIT_URL", Group: GroupSubtitles, Label: "subfit URL", Type: TypeURL, Secret: true, Editable: true, Clearable: true},
	{Key: "subfit_token", Env: "MARQUEE_SUBFIT_TOKEN", Group: GroupSubtitles, Label: "subfit API token", Type: TypeText, Secret: true, Editable: true, Clearable: true},
	{Key: "rescan_interval", Env: "MARQUEE_RESCAN_INTERVAL", Group: GroupSchedule, Label: "Check library folders every", Type: TypeDuration, Editable: true, Default: "30m"},
	{Key: "dry_run", Env: "MARQUEE_DRY_RUN", Group: GroupSchedule, Label: "Dry run", Type: TypeBoolean, Editable: true, Default: "false"},
	{Key: "torbox_api_key", Env: "MARQUEE_TORBOX_API_KEY", Group: GroupTorBox, Label: "TorBox API key", Type: TypeText, Secret: true, Editable: true, Clearable: true},
	{Key: "torbox_max_active", Env: "MARQUEE_TORBOX_MAX_ACTIVE", Group: GroupTorBox, Label: "Uncached releases at once", Type: TypeInteger, Editable: true, Default: "2", Min: 1},
	{Key: "torbox_stall_timeout", Env: "MARQUEE_TORBOX_STALL_TIMEOUT", Group: GroupTorBox, Label: "Give up on a stuck torrent after", Type: TypeDuration, Editable: true, Default: "30m", Min: int64(time.Second)},
	{Key: "torbox_max_lifetime", Env: "MARQUEE_TORBOX_MAX_LIFETIME", Group: GroupTorBox, Label: "Give up on a slow torrent after", Type: TypeDuration, Editable: true, Default: "4h", Min: int64(time.Second)},
	{Key: "torbox_delete_on_complete", Env: "MARQUEE_TORBOX_DELETE_ON_COMPLETE", Group: GroupTorBox, Label: "Remove from TorBox after import", Type: TypeBoolean, Editable: true, Default: "true"},
	{Key: "default_movie_profile", Env: "MARQUEE_DEFAULT_MOVIE_PROFILE", Group: GroupProfiles, Label: "Default movie profile", Type: TypeProfile, Editable: true, Default: DefaultProfileName},
	{Key: "default_series_profile", Env: "MARQUEE_DEFAULT_SERIES_PROFILE", Group: GroupProfiles, Label: "Default series profile", Type: TypeProfile, Editable: true, Default: DefaultProfileName},
	{Key: "movies_path", Env: "MARQUEE_MOVIES_PATH", Group: GroupPaths, Label: "Movies path", Type: TypePath, Required: true},
	{Key: "series_path", Env: "MARQUEE_SERIES_PATH", Group: GroupPaths, Label: "Series path", Type: TypePath, Required: true},
	{Key: "temp_path", Env: "MARQUEE_TEMP_PATH", Group: GroupPaths, Label: "Temp path", Type: TypePath, Required: true},
	{Key: "listen", Env: "MARQUEE_LISTEN", Group: GroupServer, Label: "Listen address", Type: TypeText, Default: ":8080"},
	{Key: "data_dir", Env: "MARQUEE_DATA_DIR", Group: GroupServer, Label: "Data directory", Type: TypePath, Required: true},
	{Key: "api_token", Env: "MARQUEE_API_TOKEN", Group: GroupServer, Label: "API token", Type: TypeText, Secret: true},
}

// DefByKey finds a setting by its key.
func DefByKey(key string) (Def, bool) {
	for _, d := range Defs {
		if d.Key == key {
			return d, true
		}
	}
	return Def{}, false
}

// Check judges a raw value without ever repeating it; the empty string
// means it is fine. An empty value is judged by Clearable and Required,
// not here. Profile names are checked against the profiles given.
func (d Def) Check(raw string, profiles map[string]Profile) string {
	if raw == "" {
		return ""
	}
	switch d.Type {
	case TypeURL:
		// url.Parse errors quote the input, which may be a credential.
		u, err := url.Parse(raw)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
			return "is not a valid http(s) URL"
		}
	case TypeDuration:
		n, err := time.ParseDuration(raw)
		if err != nil || int64(n) < d.Min {
			if d.Min == 0 {
				return "must be a duration such as 30m, or 0 to turn the timer off"
			}
			return "must be a duration of at least 1s, such as 30m"
		}
	case TypeInteger:
		n, err := strconv.Atoi(raw)
		if err != nil || int64(n) < d.Min {
			return fmt.Sprintf("must be a whole number of at least %d", d.Min)
		}
	case TypeBoolean:
		if _, err := strconv.ParseBool(raw); err != nil {
			return "must be true or false"
		}
	case TypeProfile:
		if _, ok := profiles[raw]; !ok {
			return "must be the name of a defined profile"
		}
	}
	return ""
}

// Resolved is one setting with the layer its value came from.
type Resolved struct {
	Def Def
	// Raw is the value as written; for a setting that is not set it is the default.
	Raw    string
	Source Source
	// Set is false when no layer gave a value, whatever the default is.
	Set bool
}

// EnvLocked says an environment variable holds the value, so it cannot be changed.
func (r Resolved) EnvLocked() bool { return r.Source == SourceEnv }

func (b Base) lookup(d Def, saved map[string]string) Resolved {
	if v := b.getenv(d.Env); v != "" {
		return Resolved{Def: d, Raw: v, Source: SourceEnv, Set: true}
	}
	if d.Editable {
		if v, ok := saved[d.Key]; ok {
			return Resolved{Def: d, Raw: v, Source: SourceSaved, Set: v != ""}
		}
	}
	if v := b.file[d.Key]; v != "" {
		return Resolved{Def: d, Raw: v, Source: SourceFile, Set: true}
	}
	return Resolved{Def: d, Raw: d.Default, Source: SourceDefault}
}

// Inspect lists every setting with where its value comes from, given the saved values.
func (b Base) Inspect(saved map[string]string) []Resolved {
	out := make([]Resolved, 0, len(Defs))
	for _, d := range Defs {
		out = append(out, b.lookup(d, saved))
	}
	return out
}

// layeredProfiles merges the profiles by precedence, saved over file over
// built in, and says where each one comes from. The built-in profile is
// there only when the file defines none.
func (b Base) layeredProfiles() (map[string]Profile, map[string]Source) {
	all := make(map[string]Profile, len(b.profiles)+len(b.saved)+1)
	sources := make(map[string]Source, len(b.profiles)+len(b.saved)+1)
	if len(b.profiles) == 0 {
		all[DefaultProfileName] = DefaultProfile()
		sources[DefaultProfileName] = SourceDefault
	}
	for n, p := range b.profiles {
		all[n], sources[n] = p, SourceFile
	}
	for n, p := range b.saved {
		all[n], sources[n] = p, SourceSaved
	}
	return all, sources
}

// DefinesProfile says whether a profile of this name exists below the saved
// ones: in the file, or built in when the file has none.
func (b Base) DefinesProfile(name string) bool {
	if len(b.profiles) == 0 {
		return name == DefaultProfileName
	}
	_, ok := b.profiles[name]
	return ok
}

// Resolve builds the configuration with the precedence environment, saved,
// file, default. No returned error contains a setting's value.
func (b Base) Resolve(saved map[string]string) (Config, error) {
	res := b.Inspect(saved)
	var missing []string
	for _, r := range res {
		if r.Def.Required && r.Raw == "" {
			missing = append(missing, fmt.Sprintf("%s (%s in the config file)", r.Def.Env, r.Def.Key))
		}
	}
	if len(missing) > 0 {
		return Config{}, fmt.Errorf("missing required setting(s): %s", strings.Join(missing, ", "))
	}
	v := map[string]string{}
	for _, r := range res {
		if msg := r.Def.Check(r.Raw, nil); msg != "" && r.Def.Type != TypeProfile {
			return Config{}, errors.New(r.Def.label(r.Source) + " " + msg)
		}
		v[r.Def.Key] = r.Raw
	}

	dryRun, _ := strconv.ParseBool(v["dry_run"])
	deleteDone, _ := strconv.ParseBool(v["torbox_delete_on_complete"])
	maxActive, _ := strconv.Atoi(v["torbox_max_active"])
	rescan, _ := time.ParseDuration(v["rescan_interval"])
	stall, _ := time.ParseDuration(v["torbox_stall_timeout"])
	lifetime, _ := time.ParseDuration(v["torbox_max_lifetime"])
	c := Config{
		AIOStreamsManifestURL:  Secret(v["aiostreams_manifest_url"]),
		TMDBKey:                Secret(v["tmdb_key"]),
		OMDbKey:                Secret(v["omdb_key"]),
		MoviesPath:             v["movies_path"],
		SeriesPath:             v["series_path"],
		TempPath:               v["temp_path"],
		DataDir:                v["data_dir"],
		JellyfinURL:            v["jellyfin_url"],
		JellyfinKey:            Secret(v["jellyfin_key"]),
		SubfitURL:              Secret(v["subfit_url"]),
		Listen:                 v["listen"],
		APIToken:               Secret(v["api_token"]),
		SubfitToken:            Secret(v["subfit_token"]),
		DryRun:                 dryRun,
		RescanInterval:         rescan,
		TorBoxAPIKey:           Secret(v["torbox_api_key"]),
		TorBoxMaxActive:        maxActive,
		TorBoxStallTimeout:     stall,
		TorBoxMaxLifetime:      lifetime,
		TorBoxDeleteOnComplete: deleteDone,
	}
	c.Profiles, c.ProfileSources = b.layeredProfiles()
	if err := resolveProfiles(&c, v["default_movie_profile"], v["default_series_profile"]); err != nil {
		return Config{}, err
	}
	return c, nil
}

// NewBase builds a Base from values given directly: env is what the
// environment holds, file what the config file holds, by setting key. The
// fake uses it to serve settings without a real environment.
func NewBase(env, file map[string]string, profiles map[string]Profile) Base {
	return Base{getenv: func(name string) string { return env[name] }, file: file, profiles: profiles}
}
