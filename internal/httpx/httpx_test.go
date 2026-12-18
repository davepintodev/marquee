package httpx_test

import (
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/davepintodev/marquee/internal/httpx"
)

func TestAnErrorBodyClosedWithCloseLeavesItsConnectionForTheNextRequest(t *testing.T) {
	t.Parallel()
	var conns atomic.Int32
	srv := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		http.Error(w, strings.Repeat("unwanted ", 500), http.StatusServiceUnavailable)
	}))
	srv.Config.ConnState = func(_ net.Conn, s http.ConnState) {
		if s == http.StateNew {
			conns.Add(1)
		}
	}
	srv.Start()
	defer srv.Close()

	c := &http.Client{Transport: httpx.Transport(4)}
	for range 3 {
		func() {
			resp, err := c.Get(srv.URL)
			if err != nil {
				t.Fatal(err)
			}
			defer func() { httpx.Close(resp.Body) }()
		}()
	}
	if n := conns.Load(); n != 1 {
		t.Errorf("three requests opened %d connections, want 1", n)
	}
	if tr := httpx.Transport(6); tr.MaxIdleConnsPerHost != 6 || tr.MaxIdleConns < 6 {
		t.Errorf("transport keeps %d per host, %d in all", tr.MaxIdleConnsPerHost, tr.MaxIdleConns)
	}
}
