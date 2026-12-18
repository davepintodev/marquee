package server

import (
	"bytes"
	"compress/gzip"
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"testing/fstest"
)

func TestIconFilesAreServedWithTheirContentType(t *testing.T) {
	t.Parallel()
	ui := fstest.MapFS{
		"index.html":           {Data: []byte("<html></html>")},
		"favicon.svg":          {Data: []byte("<svg/>")},
		"favicon.ico":          {Data: []byte{0, 0, 1, 0}},
		"apple-touch-icon.png": {Data: []byte("png")},
		"icon-192.png":         {Data: []byte("png")},
		"icon-512.png":         {Data: []byte("png")},
		"wordmark.svg":         {Data: []byte("<svg/>")},
		"manifest.webmanifest": {Data: []byte("{}")},
	}
	h := New(ui, http.NotFoundHandler())

	cases := []struct{ path, want string }{
		{"/favicon.svg", "image/svg+xml"},
		{"/favicon.ico", "image/vnd.microsoft.icon"},
		{"/apple-touch-icon.png", "image/png"},
		{"/icon-192.png", "image/png"},
		{"/icon-512.png", "image/png"},
		{"/wordmark.svg", "image/svg+xml"},
		{"/manifest.webmanifest", "application/manifest+json"},
	}
	for _, c := range cases {
		t.Run(c.path, func(t *testing.T) {
			rec := httptest.NewRecorder()
			h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, c.path, nil))
			if rec.Code != http.StatusOK {
				t.Fatalf("status = %d, want 200", rec.Code)
			}
			if got := rec.Header().Get("Content-Type"); got != c.want {
				t.Fatalf("Content-Type = %q, want %q", got, c.want)
			}
		})
	}
}

func gz(t *testing.T, b []byte) string {
	t.Helper()
	r, err := gzip.NewReader(bytes.NewReader(b))
	if err != nil {
		t.Fatalf("body is not gzip: %v", err)
	}
	out, err := io.ReadAll(r)
	if err != nil {
		t.Fatal(err)
	}
	return string(out)
}

type answer struct {
	StatusCode int
	Header     http.Header
}

func get(t *testing.T, base, path string, hdr map[string]string) (answer, []byte) {
	t.Helper()
	req, err := http.NewRequest(http.MethodGet, base+path, nil)
	if err != nil {
		t.Fatal(err)
	}
	// An explicit header turns off the transport's own gunzip, so the
	// bytes are what the server sent.
	req.Header.Set("Accept-Encoding", "identity")
	for k, v := range hdr {
		req.Header.Set(k, v)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = res.Body.Close() }()
	body, err := io.ReadAll(res.Body)
	if err != nil {
		t.Fatal(err)
	}
	return answer{res.StatusCode, res.Header}, body
}

func bigJSON() string { return `{"items":"` + strings.Repeat("marquee ", 400) + `"}` }

func newUI(t *testing.T) string {
	t.Helper()
	ui := fstest.MapFS{
		"index.html":       {Data: []byte("<html>" + strings.Repeat("<p>x</p>", 200) + "</html>")},
		"assets/app-1.js":  {Data: []byte(strings.Repeat("console.log(1);\n", 200))},
		"assets/app-1.css": {Data: []byte(strings.Repeat("a{color:red}\n", 200))},
		"favicon.svg":      {Data: []byte(`<svg xmlns="http://www.w3.org/2000/svg">` + strings.Repeat(" ", 1500) + `</svg>`)},
	}
	api := http.NewServeMux()
	api.HandleFunc("/api/wall", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, bigJSON())
	})
	api.HandleFunc("/api/small", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"ok":true}`)
	})
	api.HandleFunc("/api/images/poster/t1", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "image/svg+xml")
		_, _ = io.WriteString(w, strings.Repeat("<svg/>", 500))
	})
	api.HandleFunc("/api/people/7/image", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "image/svg+xml")
		_, _ = io.WriteString(w, strings.Repeat("<svg/>", 500))
	})
	api.HandleFunc("/api/events", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		w.WriteHeader(http.StatusOK)
		fl := w.(http.Flusher)
		_, _ = io.WriteString(w, "data: one\n\n")
		fl.Flush()
		<-r.Context().Done()
	})
	api.HandleFunc("/api/stream", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		fl := w.(http.Flusher)
		_, _ = io.WriteString(w, "[1,")
		fl.Flush()
		<-r.Context().Done()
	})
	srv := httptest.NewServer(New(ui, api))
	t.Cleanup(srv.Close)
	return srv.URL
}

func TestAssetsAreImmutableAndCompressed(t *testing.T) {
	t.Parallel()
	base := newUI(t)
	for _, p := range []string{"/assets/app-1.js", "/assets/app-1.css"} {
		res, body := get(t, base, p, map[string]string{"Accept-Encoding": "gzip"})
		if got := res.Header.Get("Cache-Control"); got != "public, max-age=31536000, immutable" {
			t.Errorf("%s Cache-Control = %q", p, got)
		}
		if got := res.Header.Get("Content-Encoding"); got != "gzip" {
			t.Errorf("%s Content-Encoding = %q", p, got)
		}
		if got := res.Header.Get("Vary"); !strings.Contains(got, "Accept-Encoding") {
			t.Errorf("%s Vary = %q", p, got)
		}
		if n := res.Header.Get("Content-Length"); n != "" && n == strconv.Itoa(len(gz(t, body))) {
			t.Errorf("%s keeps the Content-Length of the uncompressed body", p)
		}
		if !strings.Contains(gz(t, body), "color:red") && !strings.Contains(gz(t, body), "console.log") {
			t.Errorf("%s decompresses to the wrong body", p)
		}
	}
	res, body := get(t, base, "/assets/app-1.js", nil)
	if res.Header.Get("Content-Encoding") != "" || !strings.HasPrefix(string(body), "console.log") {
		t.Errorf("a client that did not ask for gzip got Content-Encoding %q", res.Header.Get("Content-Encoding"))
	}
	if got := res.Header.Get("Cache-Control"); got != "public, max-age=31536000, immutable" {
		t.Errorf("identity Cache-Control = %q", got)
	}
}

func TestIndexRevalidatesWithAStrongETag(t *testing.T) {
	t.Parallel()
	base := newUI(t)
	for _, p := range []string{"/", "/some/client/route", "/favicon.svg"} {
		res, _ := get(t, base, p, nil)
		if got := res.Header.Get("Cache-Control"); got != "no-cache" {
			t.Errorf("%s Cache-Control = %q, want no-cache", p, got)
		}
		etag := res.Header.Get("ETag")
		if etag == "" || strings.HasPrefix(etag, "W/") {
			t.Fatalf("%s ETag = %q, want a strong tag", p, etag)
		}
		again, body := get(t, base, p, map[string]string{"If-None-Match": etag})
		if again.StatusCode != http.StatusNotModified || len(body) != 0 {
			t.Errorf("%s with its ETag = %d (%d bytes), want 304", p, again.StatusCode, len(body))
		}
		zipped, zbody := get(t, base, p, map[string]string{"Accept-Encoding": "gzip", "If-None-Match": etag})
		if zipped.StatusCode != http.StatusNotModified || len(zbody) != 0 || zipped.Header.Get("Content-Encoding") != "" {
			t.Errorf("%s gzip revalidation = %d, encoding %q", p, zipped.StatusCode, zipped.Header.Get("Content-Encoding"))
		}
	}
	a, _ := get(t, base, "/", nil)
	b, _ := get(t, base, "/assets/app-1.js", nil)
	if a.Header.Get("ETag") == b.Header.Get("ETag") {
		t.Error("different files share an ETag")
	}
}

func TestIndexIsCompressed(t *testing.T) {
	t.Parallel()
	base := newUI(t)
	res, body := get(t, base, "/", map[string]string{"Accept-Encoding": "gzip"})
	if res.Header.Get("Content-Encoding") != "gzip" || !strings.HasPrefix(gz(t, body), "<html>") {
		t.Fatalf("/ Content-Encoding = %q", res.Header.Get("Content-Encoding"))
	}
	res, _ = get(t, base, "/favicon.svg", map[string]string{"Accept-Encoding": "gzip"})
	if res.Header.Get("Content-Encoding") != "gzip" {
		t.Errorf("svg Content-Encoding = %q", res.Header.Get("Content-Encoding"))
	}
}

func TestAPIJSONIsCompressedButImagesAndSmallBodiesAreNot(t *testing.T) {
	t.Parallel()
	base := newUI(t)
	acceptGzip := map[string]string{"Accept-Encoding": "gzip"}

	res, body := get(t, base, "/api/wall", acceptGzip)
	if res.Header.Get("Content-Encoding") != "gzip" || gz(t, body) != bigJSON() {
		t.Errorf("/api/wall Content-Encoding = %q", res.Header.Get("Content-Encoding"))
	}
	if res.Header.Get("Cache-Control") != "" {
		t.Errorf("an API answer got Cache-Control %q", res.Header.Get("Cache-Control"))
	}

	res, body = get(t, base, "/api/wall", nil)
	if res.Header.Get("Content-Encoding") != "" || string(body) != bigJSON() {
		t.Error("/api/wall is compressed for a client that did not ask")
	}

	for _, p := range []string{"/api/images/poster/t1", "/api/people/7/image"} {
		res, body = get(t, base, p, acceptGzip)
		if res.Header.Get("Content-Encoding") != "" || res.Header.Get("Vary") != "" || len(body) != 3000 {
			t.Errorf("%s Content-Encoding = %q, Vary = %q, %d bytes", p, res.Header.Get("Content-Encoding"), res.Header.Get("Vary"), len(body))
		}
	}

	res, body = get(t, base, "/api/small", acceptGzip)
	if res.Header.Get("Content-Encoding") != "" || string(body) != `{"ok":true}` {
		t.Errorf("/api/small Content-Encoding = %q", res.Header.Get("Content-Encoding"))
	}
}

func TestEventStreamStaysUncompressedAndFlushes(t *testing.T) {
	t.Parallel()
	base := newUI(t)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, base+"/api/events", nil)
	req.Header.Set("Accept-Encoding", "gzip")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = res.Body.Close() }()
	if res.Header.Get("Content-Encoding") != "" {
		t.Fatalf("Content-Encoding = %q", res.Header.Get("Content-Encoding"))
	}
	buf := make([]byte, len("data: one"))
	if _, err := io.ReadFull(res.Body, buf); err != nil || string(buf) != "data: one" {
		t.Fatalf("no early event: %q, %v", buf, err)
	}
}

func TestAFlushedJSONStreamIsDeliveredWhileCompressed(t *testing.T) {
	t.Parallel()
	base := newUI(t)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, base+"/api/stream", nil)
	req.Header.Set("Accept-Encoding", "gzip")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = res.Body.Close() }()
	zr, err := gzip.NewReader(res.Body)
	if err != nil {
		t.Fatal(err)
	}
	buf := make([]byte, 3)
	if _, err := io.ReadFull(zr, buf); err != nil || string(buf) != "[1," {
		t.Fatalf("no early chunk: %q, %v", buf, err)
	}
}
