package httpapi

import (
	"context"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/davepintodev/marquee/internal/catalog"
	"github.com/davepintodev/marquee/internal/config"
	"github.com/davepintodev/marquee/internal/settings"
)

// signalHold tells the test the moment a title write has taken its hold on the profiles.
type signalHold struct {
	*settings.Manager
	held chan struct{}
}

func (s signalHold) HoldProfiles() func() {
	release := s.Manager.HoldProfiles()
	select {
	case s.held <- struct{}{}:
	default:
	}
	return release
}

// gate stops the catalog's next read of the clock, which a title insert makes
// while it holds the database's only write connection.
type gate struct {
	armed            atomic.Bool
	entered, release chan struct{}
	once             sync.Once
}

func (g *gate) open() { g.once.Do(func() { close(g.release) }) }

func (g *gate) now() time.Time {
	if g.armed.CompareAndSwap(true, false) {
		g.entered <- struct{}{}
		<-g.release
	}
	return time.Now()
}

type raceRig struct {
	srv   *httptest.Server
	store *catalog.Store
	held  chan struct{}
	gate  *gate
}

func newRaceRig(t *testing.T) *raceRig {
	t.Helper()
	g := &gate{entered: make(chan struct{}), release: make(chan struct{})}
	store, err := catalog.Open(t.TempDir(), g.now)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = store.Close() })
	file := map[string]string{
		"aiostreams_manifest_url": "http://aio.example.test/stremio/u/p/manifest.json", "tmdb_key": "k",
		"movies_path": "/m", "series_path": "/s", "temp_path": "/t", "data_dir": "/d",
	}
	mgr, err := settings.New(context.Background(), config.NewBase(nil, file, nil), store)
	if err != nil {
		t.Fatal(err)
	}
	rig := &raceRig{store: store, held: make(chan struct{}, 1), gate: g}
	h := New(Deps{
		Catalog: store, TMDB: detailsOnly{}, Settings: signalHold{mgr, rig.held},
		Log: slog.New(slog.DiscardHandler), Live: Live{Profiles: mgr.Config().ProfileSet()},
	})
	mgr.OnChange(func(_, now config.Config) { h.SetLive(Live{Profiles: now.ProfileSet()}) })
	rig.srv = httptest.NewServer(h)
	t.Cleanup(rig.srv.Close)

	if status, _ := send(t, rig.srv, "POST", "/api/profiles", `{"name":"x","qualities":["DVD"]}`); status != http.StatusCreated {
		t.Fatalf("create: %d", status)
	}
	return rig
}

// writeBlocked runs a title write that names profile x while another insert
// keeps the database's write connection, so the write stops inside the
// catalog, after it took its hold on the profiles. It then deletes x, lets
// the insert go, and returns what the write and the delete answered.
func (r *raceRig) writeBlocked(t *testing.T, method, path, body string) (writeStatus, deleteStatus int) {
	t.Helper()
	r.gate.armed.Store(true)
	t.Cleanup(r.gate.open)
	go func() {
		_, _, _ = r.store.Add(context.Background(), catalog.NewTitle{Kind: "movie", TMDBID: 1, Title: "Blocker"})
	}()
	select {
	case <-r.gate.entered:
	case <-time.After(5 * time.Second):
		t.Fatal("the blocking insert never started")
	}
	write, del := make(chan int, 1), make(chan int, 1)
	go func() {
		status, _ := send(t, r.srv, method, path, body)
		write <- status
	}()
	select {
	case <-r.held:
	case <-time.After(5 * time.Second):
		t.Fatal("the title write never took its hold")
	}
	go func() {
		status, _ := send(t, r.srv, "DELETE", "/api/profiles/x", "")
		del <- status
	}()
	time.Sleep(300 * time.Millisecond)
	r.gate.open()
	for range 2 {
		select {
		case writeStatus = <-write:
		case deleteStatus = <-del:
		case <-time.After(10 * time.Second):
			t.Fatal("a request never finished")
		}
	}
	return writeStatus, deleteStatus
}

func (r *raceRig) profileListed(t *testing.T) bool {
	t.Helper()
	_, v := send(t, r.srv, "GET", "/api/profiles", "")
	for _, p := range v["profiles"].([]any) {
		if p.(map[string]any)["name"] == "x" {
			return true
		}
	}
	return false
}

func TestADeleteWaitsForATitleBeingAddedWithTheProfileAndThenRefusesIt(t *testing.T) {
	r := newRaceRig(t)
	added, deleted := r.writeBlocked(t, "POST", "/api/titles", `{"kind":"movie","tmdbId":438631,"profile":"x"}`)
	if added != http.StatusCreated || deleted != http.StatusConflict {
		t.Errorf("add %d, delete %d; want 201 and 409", added, deleted)
	}
	if !r.profileListed(t) {
		t.Error("the profile a title names was deleted")
	}
}

func TestADeleteWaitsForATitleBeingPatchedToTheProfileAndThenRefusesIt(t *testing.T) {
	r := newRaceRig(t)
	if status, _ := send(t, r.srv, "POST", "/api/titles", `{"kind":"movie","tmdbId":438631}`); status != http.StatusCreated {
		t.Fatalf("add: %d", status)
	}
	patched, deleted := r.writeBlocked(t, "PATCH", "/api/titles/movie-438631", `{"profile":"x"}`)
	if patched != http.StatusOK || deleted != http.StatusConflict {
		t.Errorf("patch %d, delete %d; want 200 and 409", patched, deleted)
	}
	if !r.profileListed(t) {
		t.Error("the profile a title names was deleted")
	}
}
