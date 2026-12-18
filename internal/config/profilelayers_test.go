package config_test

import (
	"reflect"
	"strings"
	"testing"

	"github.com/davepintodev/marquee/internal/config"
)

var essentials = map[string]string{
	"aiostreams_manifest_url": "http://aio.example.test/stremio/u/p/manifest.json", "tmdb_key": "k",
	"movies_path": "/m", "series_path": "/s", "temp_path": "/t", "data_dir": "/d",
}

func TestProfileNormalizeNamesEveryProblemByItsAPIField(t *testing.T) {
	t.Parallel()
	_, problems := config.Profile{
		Qualities:         []string{"nope"},
		Reject:            []string{"x"},
		Prefer:            []string{"y"},
		SizeLimits:        config.SizeLimits{MinMB: -1},
		AudioLanguages:    []string{"english"},
		SubtitleLanguages: []string{"zz"},
	}.Normalize()
	var got []string
	for _, p := range problems {
		got = append(got, p.APIField())
	}
	want := []string{"qualities", "reject", "prefer", "sizeLimits.minMb", "audioLanguages", "subtitleLanguages"}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("fields %v, want %v", got, want)
	}
	_, problems = config.Profile{Qualities: []string{"DVD"}, SizeLimits: config.SizeLimits{MinMB: 9, MaxMB: 3}}.Normalize()
	if len(problems) != 1 || problems[0].APIField() != "sizeLimits" {
		t.Errorf("min above max: %v", problems)
	}
	p, problems := config.Profile{Qualities: []string{"DVD"}, AudioLanguages: []string{"es-mx", "ES-MX"}}.Normalize()
	if len(problems) != 0 || !reflect.DeepEqual(p.AudioLanguages, []string{"es-MX"}) {
		t.Errorf("languages are normalised without repeats: %v %v", p.AudioLanguages, problems)
	}
}

func TestCheckProfileName(t *testing.T) {
	t.Parallel()
	for name, ok := range map[string]bool{
		"kids": true, "TV safe 4K": true, "été": true,
		"": false, "  ": false, " x": false, "x ": false, "a/b": false, "a\nb": false, strings.Repeat("x", 65): false,
	} {
		if got := config.CheckProfileName(name) == ""; got != ok {
			t.Errorf("%q: ok %v, want %v", name, got, ok)
		}
	}
}

func TestSavedProfilesBeatFileProfilesWhichBeatTheBuiltInOneAndEachSaysWhereItCameFrom(t *testing.T) {
	t.Parallel()
	saved := map[string]config.Profile{"a": {Qualities: []string{"DVD"}}, "default": {Qualities: []string{"SDTV"}}}
	b := config.NewBase(nil, essentials, nil).WithSavedProfiles(saved)
	cfg, err := b.Resolve(nil)
	if err != nil {
		t.Fatal(err)
	}
	if cfg.ProfileSources["default"] != config.SourceSaved || cfg.ProfileSources["a"] != config.SourceSaved || cfg.Profiles["default"].Qualities[0] != "SDTV" {
		t.Errorf("saved over built-in: %v %v", cfg.ProfileSources, cfg.Profiles["default"])
	}
	cfg, err = config.NewBase(nil, essentials, nil).WithSavedProfiles(map[string]config.Profile{"a": saved["a"]}).Resolve(nil)
	if err != nil || cfg.ProfileSources["default"] != config.SourceDefault || len(cfg.Profiles) != 2 {
		t.Errorf("the built-in profile stays while the file has none: %v %v", cfg.ProfileSources, err)
	}

	file := map[string]config.Profile{"default": {Qualities: []string{"HDTV-720p"}}, "b": {Qualities: []string{"DVD"}}}
	cfg, err = config.NewBase(nil, essentials, file).WithSavedProfiles(map[string]config.Profile{"b": {Qualities: []string{"SDTV"}}}).Resolve(nil)
	if err != nil {
		t.Fatal(err)
	}
	if cfg.ProfileSources["default"] != config.SourceFile || cfg.ProfileSources["b"] != config.SourceSaved || cfg.Profiles["b"].Qualities[0] != "SDTV" || len(cfg.Profiles) != 2 {
		t.Errorf("saved over file: %v %v", cfg.ProfileSources, cfg.Profiles)
	}
	if cfg.Profiles["default"].Qualities[0] != "HDTV-720p" {
		t.Errorf("a file profile stays: %v", cfg.Profiles["default"])
	}
}

func TestProfileUsageCountsTitlesThatNameNoneAgainstTheDefaultOfTheirKind(t *testing.T) {
	t.Parallel()
	ps := config.ProfileSet{
		Profiles:     map[string]config.Profile{"a": {}, "b": {}, "default": {}},
		DefaultMovie: "a", DefaultSeries: "b",
	}
	got := ps.Usage(map[string]int{"": 2, "b": 1, "gone": 4}, map[string]int{"": 3, "a": 1})
	want := map[string]int{"a": 2 + 4 + 1, "b": 1 + 3}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("usage %v, want %v", got, want)
	}
}
