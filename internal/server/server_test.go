package server

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"testing/fstest"
)

func TestIconFilesAreServedWithTheirContentType(t *testing.T) {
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
