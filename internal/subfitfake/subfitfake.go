// Package subfitfake is a subfit for tests: it records the webhooks marquee
// sends to /hook/marquee, answers /files/status from the states it is given
// and /healthz from its problems, and can be told to fail or answer slowly.
package subfitfake

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync"
	"time"
)

// Hook is one webhook the fake received.
type Hook struct {
	Event        string `json:"event"`
	Library      string `json:"library"`
	Path         string `json:"path"`
	PreviousPath string `json:"previousPath"`
	// URLPath and ContentType are how the request arrived.
	URLPath, ContentType string
	// Fields are the JSON keys the body carried.
	Fields []string
}

// File is what the fake answers for one file: State is one of synced,
// flagged, skipped and pending; a file never set answers unknown.
type File struct {
	State, Reason, ProcessedAt string
}

// FileRef names a file the way the webhook does.
type FileRef struct{ Library, Path string }

type Server struct {
	URL string
	srv *httptest.Server

	mu     sync.Mutex
	calls  int
	hooks  []Hook
	status int
	delay  time.Duration

	files      map[FileRef]File
	asked      [][]FileRef
	statusFail int
	problems   []string
	healthFail int
	quit       chan struct{}
	once       sync.Once
}

func New() *Server {
	s := &Server{quit: make(chan struct{})}
	s.srv = httptest.NewServer(http.HandlerFunc(s.handle))
	s.URL = s.srv.URL
	return s
}

func (s *Server) Close() {
	s.once.Do(func() {
		close(s.quit)
		s.srv.Close()
	})
}

// Calls is the number of webhooks received, whatever they were answered.
func (s *Server) Calls() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.calls
}

// Hooks returns the webhooks received, in arrival order.
func (s *Server) Hooks() []Hook {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]Hook(nil), s.hooks...)
}

// FailWith makes every webhook answer status; zero heals the server.
func (s *Server) FailWith(status int) {
	s.mu.Lock()
	s.status = status
	s.mu.Unlock()
}

// Delay makes every webhook wait d before it is answered.
func (s *Server) Delay(d time.Duration) {
	s.mu.Lock()
	s.delay = d
	s.mu.Unlock()
}

// SetFile makes /files/status answer f for a file.
func (s *Server) SetFile(library, path string, f File) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.files == nil {
		s.files = map[FileRef]File{}
	}
	s.files[FileRef{library, path}] = f
}

// StatusRequests returns the paths each /files/status request asked about,
// in arrival order.
func (s *Server) StatusRequests() [][]FileRef {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([][]FileRef(nil), s.asked...)
}

// FailStatus makes /files/status answer status; zero heals it.
func (s *Server) FailStatus(status int) {
	s.mu.Lock()
	s.statusFail = status
	s.mu.Unlock()
}

// Unhealthy makes /healthz answer 503 with these problems; none heals it.
func (s *Server) Unhealthy(problems ...string) {
	s.mu.Lock()
	s.problems = problems
	s.mu.Unlock()
}

// FailHealth makes /healthz answer status with no body; zero heals it.
func (s *Server) FailHealth(status int) {
	s.mu.Lock()
	s.healthFail = status
	s.mu.Unlock()
}

func (s *Server) handle(w http.ResponseWriter, r *http.Request) {
	switch r.URL.Path {
	case "/files/status":
		s.handleStatus(w, r)
	case "/healthz":
		s.handleHealth(w, r)
	default:
		s.handleHook(w, r)
	}
}

func (s *Server) handleStatus(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Paths []struct {
			Library string `json:"library"`
			Path    string `json:"path"`
		} `json:"paths"`
	}
	if r.Method != http.MethodPost || json.NewDecoder(r.Body).Decode(&req) != nil || len(req.Paths) == 0 || len(req.Paths) > 500 {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusBadRequest)
		_, _ = w.Write([]byte(`{"error":"paths must name one to 500 files"}`))
		return
	}
	type answer struct {
		Library     string `json:"library"`
		Path        string `json:"path"`
		State       string `json:"state"`
		Reason      string `json:"reason,omitempty"`
		ProcessedAt string `json:"processed_at,omitempty"`
	}
	s.mu.Lock()
	fail := s.statusFail
	asked := make([]FileRef, len(req.Paths))
	out := make([]answer, len(req.Paths))
	for i, p := range req.Paths {
		ref := FileRef{p.Library, p.Path}
		asked[i] = ref
		out[i] = answer{Library: p.Library, Path: p.Path, State: "unknown"}
		if f, ok := s.files[ref]; ok {
			out[i].State, out[i].Reason, out[i].ProcessedAt = f.State, f.Reason, f.ProcessedAt
		}
	}
	s.asked = append(s.asked, asked)
	s.mu.Unlock()
	if fail != 0 {
		w.WriteHeader(fail)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{"files": out})
}

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	problems, fail, delay := s.problems, s.healthFail, s.delay
	s.mu.Unlock()
	if delay > 0 {
		select {
		case <-time.After(delay):
		case <-r.Context().Done():
			return
		case <-s.quit:
			return
		}
	}
	w.Header().Set("Content-Type", "application/json")
	switch {
	case fail != 0:
		w.WriteHeader(fail)
	case len(problems) > 0:
		w.WriteHeader(http.StatusServiceUnavailable)
		_ = json.NewEncoder(w).Encode(map[string]any{"status": "unhealthy", "problems": problems})
	default:
		_, _ = w.Write([]byte(`{"status":"ok"}`))
	}
}

func (s *Server) handleHook(w http.ResponseWriter, r *http.Request) {
	var raw map[string]json.RawMessage
	h := Hook{URLPath: r.URL.Path, ContentType: r.Header.Get("Content-Type")}
	if err := json.NewDecoder(r.Body).Decode(&raw); err == nil {
		for k, v := range raw {
			h.Fields = append(h.Fields, k)
			var str string
			_ = json.Unmarshal(v, &str)
			switch k {
			case "event":
				h.Event = str
			case "library":
				h.Library = str
			case "path":
				h.Path = str
			case "previousPath":
				h.PreviousPath = str
			}
		}
	}
	s.mu.Lock()
	s.calls++
	s.hooks = append(s.hooks, h)
	status, delay := s.status, s.delay
	s.mu.Unlock()
	if delay > 0 {
		select {
		case <-time.After(delay):
		case <-r.Context().Done():
			return
		case <-s.quit:
			return
		}
	}
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	if status != 0 {
		w.WriteHeader(status)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write([]byte(`{"status":"queued"}`))
}
