// Package config loads marquee's settings from a JSON file and
// environment variables, and keeps secrets out of every output.
package config

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"strconv"
	"time"
)

const redacted = "[redacted]"

// Secret holds a credential. Every formatting path prints a placeholder;
// the value is only reachable through Reveal.
type Secret string

func (s Secret) Reveal() string { return string(s) }

func (s Secret) String() string {
	if s == "" {
		return ""
	}
	return redacted
}

func (s Secret) GoString() string              { return strconv.Quote(s.String()) }
func (s Secret) MarshalText() ([]byte, error)  { return []byte(s.String()), nil }
func (s Secret) LogValue() slog.Value          { return slog.StringValue(s.String()) }
func (s Secret) MarshalJSON() ([]byte, error)  { return json.Marshal(s.String()) }
func (s *Secret) UnmarshalText(b []byte) error { *s = Secret(b); return nil }
func (s *Secret) UnmarshalJSON(b []byte) error { return json.Unmarshal(b, (*string)(s)) }

// Config is marquee's complete configuration.
type Config struct {
	AIOStreamsManifestURL Secret
	TMDBKey               Secret
	// OMDbKey is optional: without it the details screen has TMDB's score only.
	OMDbKey     Secret
	MoviesPath  string
	SeriesPath  string
	TempPath    string
	DataDir     string
	JellyfinURL string
	JellyfinKey Secret
	// SubfitURL is optional: set, marquee tells subfit when files change. It
	// is a Secret because an address can carry credentials.
	SubfitURL Secret
	Listen    string
	APIToken  Secret
	// SubfitToken opens the file identity lookup and nothing else; empty
	// leaves the lookup to the API token alone.
	SubfitToken Secret
	DryRun      bool
	// RescanInterval is how often the library is read again; zero turns the timer off.
	RescanInterval time.Duration

	// TorBoxAPIKey is optional: without it marquee only downloads releases
	// the debrid service already has cached.
	TorBoxAPIKey Secret
	// TorBoxMaxActive caps the torrents TorBox is caching for marquee at once.
	TorBoxMaxActive int
	// TorBoxStallTimeout and TorBoxMaxLifetime end a caching torrent that
	// makes no progress, or takes too long overall.
	TorBoxStallTimeout, TorBoxMaxLifetime time.Duration
	// TorBoxDeleteOnComplete removes a torrent from the TorBox account once
	// its file has been imported.
	TorBoxDeleteOnComplete bool

	// Profiles is never empty after Load: without any in the file it holds
	// the built-in "default". Both defaults name one of them.
	Profiles map[string]Profile
	// ProfileSources says where each profile in Profiles comes from.
	ProfileSources       map[string]Source
	DefaultMovieProfile  string
	DefaultSeriesProfile string
}

func (c Config) LogValue() slog.Value {
	return slog.GroupValue(
		slog.Any("aiostreams_manifest_url", c.AIOStreamsManifestURL),
		slog.Any("tmdb_key", c.TMDBKey),
		slog.Any("omdb_key", c.OMDbKey),
		slog.String("movies_path", c.MoviesPath),
		slog.String("series_path", c.SeriesPath),
		slog.String("temp_path", c.TempPath),
		slog.String("data_dir", c.DataDir),
		slog.String("jellyfin_url", c.JellyfinURL),
		slog.Any("jellyfin_key", c.JellyfinKey),
		slog.Any("subfit_url", c.SubfitURL),
		slog.String("listen", c.Listen),
		slog.Any("api_token", c.APIToken),
		slog.Any("subfit_token", c.SubfitToken),
		slog.Bool("dry_run", c.DryRun),
		slog.Duration("rescan_interval", c.RescanInterval),
		slog.Any("torbox_key", c.TorBoxAPIKey),
		slog.Int("torbox_max_active", c.TorBoxMaxActive),
		slog.Duration("torbox_stall_timeout", c.TorBoxStallTimeout),
		slog.Duration("torbox_max_lifetime", c.TorBoxMaxLifetime),
		slog.Bool("torbox_delete_on_complete", c.TorBoxDeleteOnComplete),
		slog.Int("profiles", len(c.Profiles)),
		slog.String("default_movie_profile", c.DefaultMovieProfile),
		slog.String("default_series_profile", c.DefaultSeriesProfile),
	)
}

type fileConfig struct {
	AIOStreamsManifestURL string `json:"aiostreams_manifest_url"`
	TMDBKey               string `json:"tmdb_key"`
	OMDbKey               string `json:"omdb_key"`
	MoviesPath            string `json:"movies_path"`
	SeriesPath            string `json:"series_path"`
	TempPath              string `json:"temp_path"`
	DataDir               string `json:"data_dir"`
	JellyfinURL           string `json:"jellyfin_url"`
	JellyfinKey           string `json:"jellyfin_key"`
	SubfitURL             string `json:"subfit_url"`
	Listen                string `json:"listen"`
	APIToken              string `json:"api_token"`
	SubfitToken           string `json:"subfit_token"`
	DryRun                *bool  `json:"dry_run"`
	RescanInterval        string `json:"rescan_interval"`

	TorBoxAPIKey           string `json:"torbox_api_key"`
	TorBoxMaxActive        *int   `json:"torbox_max_active"`
	TorBoxStallTimeout     string `json:"torbox_stall_timeout"`
	TorBoxMaxLifetime      string `json:"torbox_max_lifetime"`
	TorBoxDeleteOnComplete *bool  `json:"torbox_delete_on_complete"`

	Profiles             map[string]Profile `json:"profiles"`
	DefaultMovieProfile  string             `json:"default_movie_profile"`
	DefaultSeriesProfile string             `json:"default_series_profile"`
}

// Load reads the file named by MARQUEE_CONFIG (if any), lets MARQUEE_*
// environment variables override it, and checks the essentials. No
// returned error ever contains a setting's value.
func Load(getenv func(string) string) (Config, error) {
	return LoadWith(getenv, nil)
}

// LoadWith is Load with saved values between the environment and the file:
// the precedence is environment, saved, file, default.
func LoadWith(getenv func(string) string, saved map[string]string) (Config, error) {
	b, err := ReadBase(getenv)
	if err != nil {
		return Config{}, err
	}
	return b.Resolve(saved)
}

// Base is the part of the configuration that never changes while marquee
// runs: the environment, the file and its profiles. Saved values are
// layered over it.
type Base struct {
	getenv   func(string) string
	file     map[string]string
	profiles map[string]Profile
	// saved are the profiles saved through the API; they beat the file's.
	saved map[string]Profile
}

// WithSavedProfiles returns the base with the profiles saved through the
// API layered over the file's and the built-in one.
func (b Base) WithSavedProfiles(saved map[string]Profile) Base {
	b.saved = saved
	return b
}

// ReadBase reads the file named by MARQUEE_CONFIG, if any.
func ReadBase(getenv func(string) string) (Base, error) {
	f, err := readFile(getenv)
	if err != nil {
		return Base{}, err
	}
	return Base{getenv: getenv, file: f.values(), profiles: f.Profiles}, nil
}

// DataDir is where the database lives, from the environment or the file
// only: it has to be known before saved settings can be read. Empty means
// it is not set.
func (b Base) DataDir() string {
	if v := b.getenv("MARQUEE_DATA_DIR"); v != "" {
		return v
	}
	return b.file["data_dir"]
}

func readFile(getenv func(string) string) (fileConfig, error) {
	var f fileConfig
	path := getenv("MARQUEE_CONFIG")
	if path == "" {
		return f, nil
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return f, fmt.Errorf("MARQUEE_CONFIG: cannot read %s", path)
	}
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&f); err != nil {
		// A syntax error's text quotes a character of the file, which may be a secret.
		var syn *json.SyntaxError
		if errors.As(err, &syn) {
			return f, fmt.Errorf("MARQUEE_CONFIG: %s is not a valid config file: invalid JSON near byte %d", path, syn.Offset)
		}
		return f, fmt.Errorf("MARQUEE_CONFIG: %s is not a valid config file: %w", path, err)
	}
	return f, nil
}

func (f fileConfig) values() map[string]string {
	v := map[string]string{}
	for k, s := range map[string]string{
		"aiostreams_manifest_url": f.AIOStreamsManifestURL, "tmdb_key": f.TMDBKey, "omdb_key": f.OMDbKey,
		"movies_path": f.MoviesPath, "series_path": f.SeriesPath, "temp_path": f.TempPath, "data_dir": f.DataDir,
		"jellyfin_url": f.JellyfinURL, "jellyfin_key": f.JellyfinKey, "subfit_url": f.SubfitURL,
		"listen": f.Listen, "api_token": f.APIToken, "subfit_token": f.SubfitToken,
		"rescan_interval": f.RescanInterval, "torbox_api_key": f.TorBoxAPIKey,
		"torbox_stall_timeout": f.TorBoxStallTimeout, "torbox_max_lifetime": f.TorBoxMaxLifetime,
		"default_movie_profile": f.DefaultMovieProfile, "default_series_profile": f.DefaultSeriesProfile,
	} {
		if s != "" {
			v[k] = s
		}
	}
	if f.DryRun != nil {
		v["dry_run"] = strconv.FormatBool(*f.DryRun)
	}
	if f.TorBoxMaxActive != nil {
		v["torbox_max_active"] = strconv.Itoa(*f.TorBoxMaxActive)
	}
	if f.TorBoxDeleteOnComplete != nil {
		v["torbox_delete_on_complete"] = strconv.FormatBool(*f.TorBoxDeleteOnComplete)
	}
	return v
}
