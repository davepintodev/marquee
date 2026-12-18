package config_test

import (
	"strings"
	"testing"
	"time"

	"github.com/davepintodev/marquee/internal/config"
)

func baseOf(env, file map[string]string) config.Base {
	e := fullEnv()
	for k := range e {
		delete(e, k)
	}
	for k, v := range env {
		e[k] = v
	}
	return config.NewBase(e, file, nil)
}

var essentialsInFile = map[string]string{
	"aiostreams_manifest_url": manifestVal, "tmdb_key": tmdbVal, "movies_path": "/m", "series_path": "/s", "temp_path": "/t", "data_dir": "/d",
}

func withEssentials(extra map[string]string) map[string]string {
	out := map[string]string{}
	for k, v := range essentialsInFile {
		out[k] = v
	}
	for k, v := range extra {
		out[k] = v
	}
	return out
}

func TestAValueComesFromTheEnvironmentThenTheSavedValueThenTheFileThenTheDefault(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name       string
		env        map[string]string
		file       map[string]string
		saved      map[string]string
		want       time.Duration
		wantSource config.Source
	}{
		{"default", nil, nil, nil, 30 * time.Minute, config.SourceDefault},
		{"file", nil, map[string]string{"rescan_interval": "20m"}, nil, 20 * time.Minute, config.SourceFile},
		{"saved over file", nil, map[string]string{"rescan_interval": "20m"}, map[string]string{"rescan_interval": "10m"}, 10 * time.Minute, config.SourceSaved},
		{"env over saved", map[string]string{"MARQUEE_RESCAN_INTERVAL": "5m"}, map[string]string{"rescan_interval": "20m"}, map[string]string{"rescan_interval": "10m"}, 5 * time.Minute, config.SourceEnv},
		{"an empty variable is not set", map[string]string{"MARQUEE_RESCAN_INTERVAL": ""}, nil, map[string]string{"rescan_interval": "10m"}, 10 * time.Minute, config.SourceSaved},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			b := baseOf(tc.env, withEssentials(tc.file))
			cfg, err := b.Resolve(tc.saved)
			if err != nil {
				t.Fatal(err)
			}
			if cfg.RescanInterval != tc.want {
				t.Errorf("interval %v, want %v", cfg.RescanInterval, tc.want)
			}
			for _, r := range b.Inspect(tc.saved) {
				if r.Def.Key == "rescan_interval" && (r.Source != tc.wantSource || r.EnvLocked() != (tc.wantSource == config.SourceEnv)) {
					t.Errorf("source %v, want %v", r.Source, tc.wantSource)
				}
			}
		})
	}
}

func TestASavedEmptyValueTurnsAnOptionalSettingOffOverTheFile(t *testing.T) {
	t.Parallel()
	b := baseOf(nil, withEssentials(map[string]string{"omdb_key": "omdb-SECRET"}))
	cfg, err := b.Resolve(map[string]string{"omdb_key": ""})
	if err != nil || cfg.OMDbKey != "" {
		t.Fatalf("%q, %v", cfg.OMDbKey, err)
	}
	for _, r := range b.Inspect(map[string]string{"omdb_key": ""}) {
		if r.Def.Key == "omdb_key" && (r.Set || r.Source != config.SourceSaved) {
			t.Errorf("omdb_key: %+v", r)
		}
	}
}

func TestSavedValuesNeverTouchAReadOnlySetting(t *testing.T) {
	t.Parallel()
	cfg, err := baseOf(nil, withEssentials(nil)).Resolve(map[string]string{"movies_path": "/elsewhere", "listen": ":1", "api_token": "x"})
	if err != nil {
		t.Fatal(err)
	}
	if cfg.MoviesPath != "/m" || cfg.Listen != ":8080" || cfg.APIToken != "" {
		t.Errorf("a read-only setting followed a saved value: %+v", cfg)
	}
}

func TestEssentialsMayBeSavedAndAreStillRequired(t *testing.T) {
	t.Parallel()
	file := withEssentials(nil)
	delete(file, "tmdb_key")
	b := baseOf(nil, file)
	if _, err := b.Resolve(nil); err == nil || !strings.Contains(err.Error(), "MARQUEE_TMDB_KEY") {
		t.Fatalf("a missing essential must be named: %v", err)
	}
	cfg, err := b.Resolve(map[string]string{"tmdb_key": "saved-key"})
	if err != nil || cfg.TMDBKey.Reveal() != "saved-key" {
		t.Errorf("a saved essential satisfies startup: %v", err)
	}
}

func TestCheckJudgesAValueWithoutQuotingIt(t *testing.T) {
	t.Parallel()
	profiles := map[string]config.Profile{"default": config.DefaultProfile()}
	cases := []struct {
		key, raw string
		bad      bool
	}{
		{"jellyfin_url", "http://host:8096", false},
		{"jellyfin_url", "ftp://SECRETvalue", true},
		{"jellyfin_url", "SECRETvalue", true},
		{"rescan_interval", "0", false},
		{"rescan_interval", "-5m", true},
		{"rescan_interval", "SECRETvalue", true},
		{"torbox_stall_timeout", "0", true},
		{"torbox_stall_timeout", "1s", false},
		{"torbox_max_active", "0", true},
		{"torbox_max_active", "3", false},
		{"torbox_max_active", "SECRETvalue", true},
		{"dry_run", "true", false},
		{"dry_run", "SECRETvalue", true},
		{"default_movie_profile", "default", false},
		{"default_movie_profile", "SECRETvalue", true},
		{"tmdb_key", "anything", false},
	}
	for _, tc := range cases {
		d, ok := config.DefByKey(tc.key)
		if !ok {
			t.Fatalf("no setting %s", tc.key)
		}
		msg := d.Check(tc.raw, profiles)
		if (msg != "") != tc.bad || strings.Contains(msg, "SECRETvalue") {
			t.Errorf("%s %q: %q", tc.key, tc.raw, msg)
		}
	}
}
