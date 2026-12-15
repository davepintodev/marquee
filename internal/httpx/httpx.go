// Package httpx holds what every client of an outside service shares: a
// transport that keeps enough connections warm, and closing a body so its
// connection can be reused.
package httpx

import (
	"io"
	"net/http"
	"time"
)

// maxDrain is how much of an unread body is read before closing it; a
// longer one costs more to read than a new connection costs to open.
const maxDrain = 64 << 10

// Close reads what is left of a body, up to a small limit, and closes it,
// so the connection goes back to the pool instead of being torn down.
func Close(body io.ReadCloser) {
	_, _ = io.Copy(io.Discard, io.LimitReader(body, maxDrain))
	_ = body.Close()
}

// Transport is Go's default transport keeping perHost idle connections to
// each host instead of two, which a burst of parallel requests would
// otherwise exhaust and dial past.
func Transport(perHost int) *http.Transport {
	t := http.DefaultTransport.(*http.Transport).Clone()
	t.MaxIdleConns = max(t.MaxIdleConns, 4*perHost)
	t.MaxIdleConnsPerHost = perHost
	t.IdleConnTimeout = 30 * time.Second
	return t
}
