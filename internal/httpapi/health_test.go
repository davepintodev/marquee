package httpapi

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/davepintodev/marquee/internal/aiostreams"
	"github.com/davepintodev/marquee/internal/catalog"
)

type pingsTMDB struct{ TMDB }

func (pingsTMDB) Ping(context.Context) error { return nil }

type pingsSource struct{}

func (pingsSource) Search(context.Context, string, string) ([]aiostreams.Stream, error) {
	return nil, nil
}
func (pingsSource) Ping(context.Context) error { return nil }

type answers struct{}

func (answers) Ping(context.Context) error { return nil }

func checksOf(t *testing.T, rec *httptest.ResponseRecorder) map[string]check {
	t.Helper()
	var body struct{ Checks []check }
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	out := map[string]check{}
	for _, c := range body.Checks {
		out[c.ID] = c
	}
	return out
}

// A Health read that began before TorBox was set up must not leave its
// probes, which never asked TorBox, for the reads after it.
func TestHealthStartedBeforeASettingsChangeIsNotReusedAfterIt(t *testing.T) {
	store, err := catalog.Open(t.TempDir(), time.Now)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = store.Close() })
	h := New(Deps{Catalog: store, TMDB: pingsTMDB{}, Source: pingsSource{}, Log: slog.New(slog.DiscardHandler)})

	before := h.lv()
	h.SetLive(Live{TorBox: answers{}})
	early := httptest.NewRecorder()
	h.healthWith(early, httptest.NewRequest(http.MethodGet, "/api/health", nil), before)
	if _, has := checksOf(t, early)["torbox"]; has {
		t.Fatalf("the read with the old settings lists TorBox: %v", checksOf(t, early))
	}

	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/health", nil))
	if c := checksOf(t, rec)["torbox"]; c.Status != "ok" || c.Name != "TorBox" {
		t.Errorf("TorBox check after the change = %+v, want it probed", c)
	}
}
