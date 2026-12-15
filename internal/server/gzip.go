package server

import (
	"compress/gzip"
	"net/http"
	"strconv"
	"strings"
	"sync"
)

// Under this size gzip's header and the CPU cost outweigh the saving.
const gzipMinSize = 256

var gzipPool = sync.Pool{New: func() any { return gzip.NewWriter(nil) }}

// compress gzips the text answers (UI files, API JSON) of clients that
// accept it. Event streams and images are passed through untouched: the
// first is long-lived and flushed per event, the second is already
// compressed.
func compress(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if skipCompression(r) {
			next.ServeHTTP(w, r)
			return
		}
		w.Header().Add("Vary", "Accept-Encoding")
		if !acceptsGzip(r) {
			next.ServeHTTP(w, r)
			return
		}
		gw := &gzipWriter{ResponseWriter: w}
		defer gw.finish()
		next.ServeHTTP(gw, r)
	})
}

func skipCompression(r *http.Request) bool {
	if r.Method != http.MethodGet || r.Header.Get("Range") != "" {
		return true
	}
	p := r.URL.Path
	if p == "/api/events" || strings.HasPrefix(p, "/api/images/") {
		return true
	}
	rest, ok := strings.CutPrefix(p, "/api/people/")
	return ok && strings.HasSuffix(rest, "/image")
}

func acceptsGzip(r *http.Request) bool {
	for _, part := range strings.Split(strings.Join(r.Header.Values("Accept-Encoding"), ","), ",") {
		name, params, _ := strings.Cut(strings.TrimSpace(part), ";")
		if !strings.EqualFold(strings.TrimSpace(name), "gzip") {
			continue
		}
		q, ok := strings.CutPrefix(strings.ReplaceAll(strings.ToLower(params), " ", ""), "q=")
		if !ok {
			return true
		}
		f, err := strconv.ParseFloat(q, 64)
		return err != nil || f > 0
	}
	return false
}

func compressible(contentType string) bool {
	t, _, _ := strings.Cut(contentType, ";")
	t = strings.ToLower(strings.TrimSpace(t))
	switch {
	case strings.HasPrefix(t, "text/") && t != "text/event-stream":
		return true
	case strings.HasSuffix(t, "+json"), strings.HasSuffix(t, "+xml"):
		return true
	}
	switch t {
	case "application/json", "application/javascript", "application/xml", "image/svg+xml":
		return true
	}
	return false
}

// gzipWriter holds the first bytes back so a small answer goes out as it
// is, and decides once it knows the size and type.
type gzipWriter struct {
	http.ResponseWriter
	status  int
	buf     []byte
	decided bool
	gz      *gzip.Writer
}

func (g *gzipWriter) Unwrap() http.ResponseWriter { return g.ResponseWriter }

func (g *gzipWriter) WriteHeader(code int) {
	if g.decided || g.status != 0 {
		return
	}
	if code < 200 || code == http.StatusNoContent || code == http.StatusNotModified {
		g.decided = true
		g.ResponseWriter.WriteHeader(code)
		return
	}
	g.status = code
}

func (g *gzipWriter) eligible(first []byte) bool {
	h := g.Header()
	if g.status == http.StatusPartialContent || h.Get("Content-Encoding") != "" || h.Get("Content-Range") != "" {
		return false
	}
	ct := h.Get("Content-Type")
	if ct == "" && len(first) > 0 {
		ct = http.DetectContentType(first)
		h.Set("Content-Type", ct)
	}
	return compressible(ct)
}

func (g *gzipWriter) start(compressing bool) {
	g.decided = true
	if g.status == 0 {
		g.status = http.StatusOK
	}
	if compressing {
		h := g.Header()
		h.Set("Content-Encoding", "gzip")
		h.Del("Content-Length")
		g.gz = gzipPool.Get().(*gzip.Writer)
		g.gz.Reset(g.ResponseWriter)
	}
	g.ResponseWriter.WriteHeader(g.status)
}

func (g *gzipWriter) Write(p []byte) (int, error) {
	if !g.decided && len(g.buf) == 0 {
		if !g.eligible(p) {
			g.start(false)
		} else if n, err := strconv.Atoi(g.Header().Get("Content-Length")); err == nil && n < gzipMinSize {
			g.start(false)
		}
	}
	if g.decided {
		return g.out(p)
	}
	g.buf = append(g.buf, p...)
	if len(g.buf) < gzipMinSize {
		return len(p), nil
	}
	g.start(true)
	_, err := g.out(g.buf)
	g.buf = nil
	return len(p), err
}

func (g *gzipWriter) out(p []byte) (int, error) {
	if g.gz != nil {
		return g.gz.Write(p)
	}
	return g.ResponseWriter.Write(p)
}

// Flush means the handler is streaming, so what it has written goes out now.
func (g *gzipWriter) Flush() {
	if !g.decided {
		g.start(g.eligible(g.buf))
		if len(g.buf) > 0 {
			_, _ = g.out(g.buf)
			g.buf = nil
		}
	}
	if g.gz != nil {
		_ = g.gz.Flush()
	}
	if f, ok := g.ResponseWriter.(http.Flusher); ok {
		f.Flush()
	}
}

func (g *gzipWriter) finish() {
	if !g.decided {
		if g.status == 0 && len(g.buf) == 0 {
			return
		}
		g.start(false)
		if len(g.buf) > 0 {
			_, _ = g.ResponseWriter.Write(g.buf)
		}
		return
	}
	if g.gz != nil {
		_ = g.gz.Close()
		g.gz.Reset(nil)
		gzipPool.Put(g.gz)
		g.gz = nil
	}
}
