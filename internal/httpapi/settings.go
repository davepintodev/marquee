package httpapi

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"sync"

	"github.com/davepintodev/marquee/internal/config"
	"github.com/davepintodev/marquee/internal/settings"
)

// Settings is the part of the settings manager the API uses.
type Settings interface {
	List() []settings.Entry
	Save(ctx context.Context, patch map[string]any) error
}

type settingJSON struct {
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
}

func settingsOf(entries []settings.Entry) []settingJSON {
	out := make([]settingJSON, 0, len(entries))
	for _, e := range entries {
		j := settingJSON{
			Key: e.Key, Label: e.Label, Group: e.Group, Type: e.Type, Secret: e.Secret, Value: e.Value,
			Set: e.Set, Source: e.Source, Editable: e.Editable, Clearable: e.Clearable,
		}
		if e.EnvVar != "" {
			j.EnvVar = &e.EnvVar
		}
		out = append(out, j)
	}
	return out
}

func (a *api) getSettings(w http.ResponseWriter, _ *http.Request) {
	if a.Settings == nil {
		fail(w, http.StatusNotImplemented, "settings are not available")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"settings": settingsOf(a.Settings.List())})
}

type failureJSON struct {
	Key     string `json:"key"`
	Message string `json:"message"`
}

func (a *api) patchSettings(w http.ResponseWriter, r *http.Request) {
	if a.Settings == nil {
		fail(w, http.StatusNotImplemented, "settings are not available")
		return
	}
	body, err := io.ReadAll(io.LimitReader(r.Body, 1<<20))
	if err != nil {
		fail(w, http.StatusBadRequest, "cannot read the request")
		return
	}
	dec := json.NewDecoder(bytes.NewReader(body))
	dec.UseNumber()
	var patch map[string]any
	if err := dec.Decode(&patch); err != nil || patch == nil {
		fail(w, http.StatusBadRequest, "body must be a JSON object of the settings to change")
		return
	}
	if len(patch) == 0 {
		fail(w, http.StatusBadRequest, "send at least one setting to change")
		return
	}
	err = a.Settings.Save(r.Context(), patch)
	var invalid *settings.ValidationError
	if errors.As(err, &invalid) {
		fails := make([]failureJSON, 0, len(invalid.Failures))
		for _, f := range invalid.Failures {
			fails = append(fails, failureJSON{f.Key, f.Message})
		}
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": invalid.Error(), "failures": fails})
		return
	}
	if err != nil {
		a.internal(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"settings": settingsOf(a.Settings.List()),
		"checks":   a.checkSaved(r.Context(), patch),
	})
}

// checkSaved runs the Health check of every service the save touched that
// is still switched on. A failed check changes nothing: the value stays saved.
func (a *api) checkSaved(ctx context.Context, patch map[string]any) []check {
	lv := a.lv()
	want := map[string]bool{}
	for k := range patch {
		switch k {
		case "aiostreams_manifest_url":
			want["aiostreams"] = true
		case "tmdb_key":
			want["tmdb"] = true
		case "torbox_api_key":
			want["torbox"] = lv.TorBox != nil
		case "jellyfin_url", "jellyfin_key":
			want["jellyfin"] = lv.Jellyfin != nil
		case "subfit_url":
			want["subfit"] = lv.Subtitles != nil
		}
	}
	timeout := a.HealthTimeout
	if timeout <= 0 {
		timeout = defaultHealthTimeout
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	probes := []struct {
		id  string
		run func(context.Context) check
	}{
		{"aiostreams", a.checkAIOStreams},
		{"tmdb", a.checkTMDB},
		{"torbox", func(ctx context.Context) check { return a.checkTorBox(ctx, lv.TorBox) }},
		{"jellyfin", func(ctx context.Context) check { return a.checkJellyfin(ctx, lv.Jellyfin) }},
		{"subfit", func(ctx context.Context) check { return a.checkSubfit(ctx, lv.Subtitles) }},
	}
	results := make([]*check, len(probes))
	var wg sync.WaitGroup
	for i, p := range probes {
		if !want[p.id] {
			continue
		}
		wg.Add(1)
		go func() {
			defer wg.Done()
			c := p.run(ctx)
			results[i] = &c
		}()
	}
	wg.Wait()
	out := []check{}
	for _, c := range results {
		if c != nil {
			out = append(out, *c)
		}
	}
	return out
}
