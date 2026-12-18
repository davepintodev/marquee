package metadata_test

import (
	"context"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/davepintodev/marquee/internal/config"
	"github.com/davepintodev/marquee/internal/metadata"
)

func TestACallRetriedAfterARateLimitKeepsTheKeyItStartedWith(t *testing.T) {
	t.Parallel()
	var mu sync.Mutex
	var keys []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		keys = append(keys, r.URL.Query().Get("api_key"))
		first := len(keys) == 1
		mu.Unlock()
		if first {
			w.WriteHeader(http.StatusTooManyRequests)
			return
		}
		_, _ = w.Write([]byte(`{"results":[]}`))
	}))
	t.Cleanup(srv.Close)

	var c *metadata.Client
	c = metadata.New(metadata.Options{
		APIBase: srv.URL, Key: config.Secret("old-key"),
		Sleep: func(context.Context, time.Duration) error {
			c.SetKey(config.Secret("new-key"))
			return nil
		},
	})
	if _, err := c.Search(context.Background(), "dune"); err != nil {
		t.Fatal(err)
	}
	mu.Lock()
	defer mu.Unlock()
	if len(keys) != 2 || keys[0] != "old-key" || keys[1] != "old-key" {
		t.Errorf("keys sent %v; a call in flight must keep its key", keys)
	}
}
