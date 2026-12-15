// Package server is marquee's HTTP surface: /api and the embedded UI.
package server

import (
	"crypto/sha256"
	"encoding/hex"
	"io"
	"io/fs"
	"mime"
	"net/http"
	"path"
	"strings"
)

// The container may have no system mime table, so the types the icon set
// needs are pinned instead of depending on one.
func init() {
	for ext, typ := range map[string]string{
		".ico":         "image/vnd.microsoft.icon",
		".svg":         "image/svg+xml",
		".webmanifest": "application/manifest+json",
	} {
		if err := mime.AddExtensionType(ext, typ); err != nil {
			panic(err)
		}
	}
}

// New serves api for every /api/ request and, for every other path, the
// UI files in ui with index.html as the fallback for client-side routes.
func New(ui fs.FS, api http.Handler) http.Handler {
	mux := http.NewServeMux()
	mux.Handle("/api/", api)
	mux.Handle("/", uiHandler(ui))
	return compress(mux)
}

const immutable = "public, max-age=31536000, immutable"

// uiHandler hashes the files once: ui is the embedded build and never
// changes, and an embed.FS carries no modification time to validate with.
func uiHandler(ui fs.FS) http.Handler {
	etags := map[string]string{}
	if ui == nil {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			http.Error(w, "web UI is not built", http.StatusNotFound)
		})
	}
	files := http.FileServerFS(ui)
	_ = fs.WalkDir(ui, ".", func(name string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return nil
		}
		f, err := ui.Open(name)
		if err != nil {
			return nil
		}
		defer func() { _ = f.Close() }()
		h := sha256.New()
		if _, err := io.Copy(h, f); err == nil {
			etags[name] = `"` + hex.EncodeToString(h.Sum(nil)[:16]) + `"`
		}
		return nil
	})
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		name := strings.TrimPrefix(path.Clean(r.URL.Path), "/")
		if etag, ok := etags[name]; ok {
			serve(files, w, r, name, etag)
			return
		}
		etag, ok := etags["index.html"]
		if !ok {
			http.Error(w, "web UI is not built", http.StatusNotFound)
			return
		}
		r2 := r.Clone(r.Context())
		r2.URL.Path = "/"
		serve(files, w, r2, "index.html", etag)
	})
}

// Built assets carry a content hash in their name, so they never change;
// everything else is revalidated against its ETag on each visit.
func serve(files http.Handler, w http.ResponseWriter, r *http.Request, name, etag string) {
	h := w.Header()
	h.Set("ETag", etag)
	if strings.HasPrefix(name, "assets/") {
		h.Set("Cache-Control", immutable)
	} else {
		h.Set("Cache-Control", "no-cache")
	}
	files.ServeHTTP(w, r)
}
