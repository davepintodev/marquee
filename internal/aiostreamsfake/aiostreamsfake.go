// Package aiostreamsfake is a stand-in for an AIOStreams instance's search
// API and manifest, for tests that must never reach the real network. It
// records the searches and manifest reads it receives and can be told to
// rate-limit, refuse the credentials, fail or hang.
package aiostreamsfake

import (
	"embed"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
)

// User and Password are the Basic-auth pair the fake accepts, and the two
// segments of its manifest URL.
const (
	User     = "00000000-0000-4000-8000-000000000001"
	Password = "test-password"
)

//go:embed fixtures/*.json
var fixtures embed.FS

// Fixture returns a committed response body by file name.
func Fixture(name string) []byte {
	b, err := fixtures.ReadFile("fixtures/" + name)
	if err != nil {
		panic("aiostreamsfake: no fixture " + name)
	}
	return b
}

// Step scripts one answer to every search: a bare status, or a hang that
// holds the request until the fake closes.
type Step struct {
	Status int
	Hang   bool
}

type Fake struct {
	srv     *httptest.Server
	release chan struct{}

	mu        sync.Mutex
	answers   map[string][]byte
	searches  []Search
	manifests int
	always    *Step
	before    func(Search)
}

// Search is one request the fake received.
type Search struct{ Type, ID string }

func New() *Fake {
	f := &Fake{answers: map[string][]byte{}, release: make(chan struct{})}
	f.srv = httptest.NewServer(http.HandlerFunc(f.serve))
	return f
}

func (f *Fake) Close() {
	f.mu.Lock()
	select {
	case <-f.release:
	default:
		close(f.release)
	}
	f.mu.Unlock()
	f.srv.Close()
}

// ManifestURL is what MARQUEE_AIOSTREAMS_MANIFEST_URL is set to.
func (f *Fake) ManifestURL() string {
	return f.srv.URL + "/stremio/" + User + "/" + Password + "/manifest.json"
}

// Host is the fake's address, for tests that check nothing leaks it.
func (f *Fake) Host() string { u, _ := url.Parse(f.srv.URL); return u.Host }

// Answer sets the response body for searches of a type ("movie" or
// "series") and Stremio id. An unset search answers no results.
func (f *Fake) Answer(typ, id string, body []byte) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.answers[typ+"|"+id] = body
}

// Before sets a function called with each search once it is recorded and
// before it is answered, for tests that change the world while a search is
// in flight. It runs outside the fake's lock.
func (f *Fake) Before(fn func(Search)) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.before = fn
}

// Fail makes every search answer with the step instead of the body.
func (f *Fake) Fail(s Step) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.always = &s
}

// Heal undoes Fail.
func (f *Fake) Heal() {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.always = nil
}

// Searches lists the requests received, in order.
func (f *Fake) Searches() []Search {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]Search(nil), f.searches...)
}

// Manifests counts the manifest reads received.
func (f *Fake) Manifests() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.manifests
}

func (f *Fake) serve(w http.ResponseWriter, r *http.Request) {
	if strings.HasPrefix(r.URL.Path, "/stremio/") {
		f.serveManifest(w, r)
		return
	}
	if r.URL.Path != "/api/v1/search" {
		http.NotFound(w, r)
		return
	}
	if u, p, ok := r.BasicAuth(); !ok || u != User || p != Password {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusUnauthorized)
		_, _ = w.Write([]byte(`{"success":false,"error":{"code":"UNAUTHORIZED","message":"invalid credentials"}}`))
		return
	}
	q := r.URL.Query()
	typ, id := q.Get("type"), q.Get("id")
	f.mu.Lock()
	f.searches = append(f.searches, Search{typ, id})
	step := f.always
	body, ok := f.answers[typ+"|"+id]
	before := f.before
	f.mu.Unlock()
	if before != nil {
		before(Search{typ, id})
	}
	if f.answerStep(w, r, step) {
		return
	}
	if !ok {
		body = Fixture("empty.json")
	}
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write(body)
}

// serveManifest answers a wrong uuid or password the way AIOStreams does:
// 400 with USER_INVALID_DETAILS, not 401.
func (f *Fake) serveManifest(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	f.manifests++
	step := f.always
	f.mu.Unlock()
	if f.answerStep(w, r, step) {
		return
	}
	w.Header().Set("Content-Type", "application/json")
	if r.URL.Path != "/stremio/"+User+"/"+Password+"/manifest.json" {
		w.WriteHeader(http.StatusBadRequest)
		_, _ = w.Write([]byte(`{"success":false,"detail":null,"data":null,"error":{"code":"USER_INVALID_DETAILS","message":"Invalid UUID or password"}}`))
		return
	}
	_, _ = w.Write([]byte(`{"id":"com.aiostreams.viren070","name":"AIOStreams","version":"0.0.0","resources":["stream"],"types":["movie","series"],"catalogs":[]}`))
}

// answerStep plays a scripted failure, if one is set, and says whether it did.
func (f *Fake) answerStep(w http.ResponseWriter, r *http.Request, step *Step) bool {
	if step == nil {
		return false
	}
	if step.Hang {
		select {
		case <-f.release:
		case <-r.Context().Done():
		}
		return true
	}
	w.WriteHeader(step.Status)
	return true
}
