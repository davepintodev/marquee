package aiostreams_test

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/davepintodev/marquee/internal/aiostreams"
	"github.com/davepintodev/marquee/internal/config"
)

func TestPingReadsTheManifestAndSaysWhyItFailed(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name   string
		status int
		body   string
		want   error
	}{
		{"manifest", 200, `{"id":"com.aiostreams.viren070","name":"AIOStreams"}`, nil},
		{"wrong uuid or password", 400, `{"success":false,"error":{"code":"USER_INVALID_DETAILS","message":"Invalid UUID or password"}}`, aiostreams.ErrRejected},
		{"unauthorized", 401, ``, aiostreams.ErrRejected},
		{"forbidden", 403, ``, aiostreams.ErrRejected},
		{"other bad request", 400, `{"success":false,"error":{"code":"INTERNAL_SERVER_ERROR"}}`, aiostreams.ErrUnavailable},
		{"rate limited", 429, ``, aiostreams.ErrRateLimited},
		{"down", 503, ``, aiostreams.ErrUnavailable},
		{"not a manifest", 200, `<html>proxy</html>`, aiostreams.ErrUnavailable},
		{"manifest without id", 200, `{"success":false}`, aiostreams.ErrUnavailable},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			var path string
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				path = r.URL.Path
				w.WriteHeader(c.status)
				_, _ = w.Write([]byte(c.body))
			}))
			defer srv.Close()
			cl, err := aiostreams.New(aiostreams.Options{Manifest: config.Secret(srv.URL + "/stremio/u-1/p-1/manifest.json")})
			if err != nil {
				t.Fatal(err)
			}
			if err := cl.Ping(context.Background()); !errors.Is(err, c.want) || (c.want == nil && err != nil) {
				t.Errorf("Ping = %v, want %v", err, c.want)
			}
			if path != "/stremio/u-1/p-1/manifest.json" {
				t.Errorf("asked %q, want the manifest", path)
			}
		})
	}
}

func TestPingStopsWhenTheContextEnds(t *testing.T) {
	t.Parallel()
	release := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		select {
		case <-release:
		case <-r.Context().Done():
		}
	}))
	defer srv.Close()
	defer close(release)
	cl, err := aiostreams.New(aiostreams.Options{Manifest: config.Secret(srv.URL + "/stremio/u-1/p-1/manifest.json")})
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()
	if err := cl.Ping(ctx); !errors.Is(err, context.DeadlineExceeded) {
		t.Errorf("Ping = %v, want the deadline", err)
	}
}
