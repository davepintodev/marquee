package httpapi

import (
	"errors"
	"net/http"
	"path/filepath"
	"strconv"
	"strings"

	"github.com/davepintodev/marquee/internal/metadata"
)

func atoi(s string) int { n, _ := strconv.Atoi(s); return n }

const placeholderPoster = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 300"><rect width="200" height="300" fill="#2a2a2e"/></svg>`
const placeholderBackdrop = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180"><rect width="320" height="180" fill="#2a2a2e"/></svg>`

// image serves a poster or backdrop from the disk cache, fetching it from
// TMDB the first time. A title TMDB has no picture for gets a plain
// placeholder, so a tile never shows a broken image.
func (a *api) image(w http.ResponseWriter, r *http.Request) {
	kind, id := r.PathValue("kind"), r.PathValue("titleId")
	tkind, tmdbID, ok := parseTitleID(id)
	if (kind != "poster" && kind != "backdrop") || !ok {
		fail(w, http.StatusNotFound, "no such image")
		return
	}
	size, ok := metadata.ImageSize(kind, r.URL.Query().Get("w"), r.URL.Query().Has("w"))
	if !ok {
		fail(w, http.StatusBadRequest, "w is not a size marquee serves for a "+kind)
		return
	}
	path, ok := a.imagePath(w, r, id, kind, tkind, tmdbID)
	if !ok {
		return
	}
	if path == "" {
		svg := placeholderPoster
		if kind == "backdrop" {
			svg = placeholderBackdrop
		}
		w.Header().Set("Content-Type", "image/svg+xml")
		w.Header().Set("Cache-Control", "public, max-age=3600")
		_, _ = w.Write([]byte(svg))
		return
	}
	a.serveImage(w, r, size, path)
}

// imagePath is TMDB's file path for a title's image, asking TMDB once for a
// title marquee has not seen, however many of its images are asked for at once.
func (a *api) imagePath(w http.ResponseWriter, r *http.Request, id, kind, tkind string, tmdbID int) (string, bool) {
	path, found, err := a.Catalog.ImagePath(r.Context(), id, kind)
	if err != nil {
		a.internal(w, r, err)
		return "", false
	}
	if found {
		return path, true
	}
	unlock := a.images.Lock(id)
	defer unlock()
	path, found, err = a.Catalog.ImagePath(r.Context(), id, kind)
	if err != nil {
		a.internal(w, r, err)
		return "", false
	}
	if found {
		return path, true
	}
	m, err := a.TMDB.Summary(r.Context(), tkind, tmdbID)
	if err != nil {
		a.upstream(w, r, err)
		return "", false
	}
	if err := a.Catalog.RememberImages(r.Context(), imageRefs(id, m)); err != nil {
		a.internal(w, r, err)
		return "", false
	}
	if kind == "backdrop" {
		return m.BackdropPath, true
	}
	return m.PosterPath, true
}

// serveImage serves a TMDB image from the disk cache, fetching it first when the cache has none.
func (a *api) serveImage(w http.ResponseWriter, r *http.Request, size, path string) {
	f, err := a.Images.Open(r.Context(), size, path)
	if err != nil {
		if errors.Is(err, metadata.ErrNotFound) {
			fail(w, http.StatusNotFound, "TMDB no longer has this image")
			return
		}
		if errors.Is(err, metadata.ErrLocal) {
			a.internal(w, r, err)
			return
		}
		a.upstream(w, r, err)
		return
	}
	defer func() { _ = f.Close() }()
	st, err := f.Stat()
	if err != nil {
		a.internal(w, r, err)
		return
	}
	// The cached file is named for its size and TMDB path, and TMDB never
	// changes the bytes behind a path, so the name and length pin the content.
	name := filepath.Base(f.Name())
	h := w.Header()
	h.Set("Content-Type", metadata.ContentType(name))
	h.Set("Cache-Control", "public, max-age=31536000, immutable")
	h.Set("ETag", `"`+strings.TrimSuffix(name, filepath.Ext(name))+"-"+strconv.FormatInt(st.Size(), 36)+`"`)
	http.ServeContent(w, r, "", st.ModTime(), f)
}
