package httpapi

import (
	"context"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/davepintodev/marquee/internal/catalog"
	"github.com/davepintodev/marquee/internal/config"
	"github.com/davepintodev/marquee/internal/metadata"
	"github.com/davepintodev/marquee/internal/settings"
)

type blockingTMDB struct {
	TMDB
	reached chan struct{}
	proceed chan struct{}
}

func (b blockingTMDB) Details(_ context.Context, kind string, id int) (metadata.Details, error) {
	close(b.reached)
	<-b.proceed
	return metadata.Details{Summary: metadata.Summary{Kind: kind, TMDBID: id, Title: "Dune", Year: 2021}}, nil
}

func TestAProfileDeletedWhileATitleIsBeingAddedWithItIsNotLeftNamedByTheTitle(t *testing.T) {
	store, err := catalog.Open(t.TempDir(), time.Now)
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
	tm := blockingTMDB{reached: make(chan struct{}), proceed: make(chan struct{})}
	h := New(Deps{Catalog: store, TMDB: tm, Settings: mgr, Log: slog.New(slog.DiscardHandler), Live: Live{Profiles: mgr.Config().ProfileSet()}})
	mgr.OnChange(func(_, now config.Config) { h.SetLive(Live{Profiles: now.ProfileSet()}) })
	srv := httptest.NewServer(h)
	t.Cleanup(srv.Close)

	if status, _ := send(t, srv, "POST", "/api/profiles", `{"name":"x","qualities":["DVD"]}`); status != http.StatusCreated {
		t.Fatalf("create: %d", status)
	}
	var wg sync.WaitGroup
	var addStatus int
	wg.Add(1)
	go func() {
		defer wg.Done()
		addStatus, _ = send(t, srv, "POST", "/api/titles", `{"kind":"movie","tmdbId":438631,"profile":"x"}`)
	}()
	<-tm.reached
	if status, _ := send(t, srv, "DELETE", "/api/profiles/x", ""); status != http.StatusNoContent {
		t.Fatalf("delete: %d", status)
	}
	close(tm.proceed)
	wg.Wait()

	if addStatus != http.StatusBadRequest {
		t.Errorf("the add named a profile that was deleted meanwhile: %d", addStatus)
	}
	titles, err := store.List(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	for _, ti := range titles {
		if ti.Profile == "x" {
			t.Errorf("%s names the deleted profile", ti.ID)
		}
	}
}
