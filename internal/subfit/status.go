package subfit

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// maxStatusPaths is the most files subfit answers for in one request.
const maxStatusPaths = 500

// File names a video the way the webhook does: its library and its path
// relative to that library's root.
type File struct{ Library, Path string }

// FileStatus is what subfit did with one file. State is synced, flagged,
// skipped or pending; a file subfit does not know is left out of an answer.
type FileStatus struct {
	File
	State       string
	Reason      string
	ProcessedAt time.Time
}

// ErrUnhealthy means subfit answers but reports problems of its own.
type ErrUnhealthy struct{ Problems []string }

func (e *ErrUnhealthy) Error() string { return "subfit reports problems" }

// ErrStatus means subfit answered, but with an HTTP status marquee did not expect.
type ErrStatus struct{ Code int }

func (e *ErrStatus) Error() string { return fmt.Sprintf("subfit answered HTTP %d", e.Code) }

// Reader asks subfit questions: what it did with files, and whether it is
// well. Unlike Client it sends nothing about changes, so it also serves a
// dry-run.
type Reader struct {
	base   string
	client *http.Client
}

// NewReader returns a reader for the subfit at o.URL, bounded by o.Timeout.
func NewReader(o Options) (*Reader, error) {
	u, err := url.Parse(o.URL.Reveal())
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return nil, errors.New("is not a valid http(s) URL")
	}
	timeout := o.Timeout
	if timeout <= 0 {
		timeout = DefaultTimeout
	}
	return &Reader{
		base: strings.TrimRight(o.URL.Reveal(), "/"),
		client: &http.Client{
			Timeout:       timeout,
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		},
	}, nil
}

// Status asks about files, in chunks subfit accepts, and returns the ones it
// knows. A path asked twice is asked once.
func (r *Reader) Status(ctx context.Context, files []File) ([]FileStatus, error) {
	seen := map[File]bool{}
	var asked []File
	for _, f := range files {
		if !seen[f] {
			seen[f] = true
			asked = append(asked, f)
		}
	}
	var out []FileStatus
	for len(asked) > 0 {
		n := min(len(asked), maxStatusPaths)
		got, err := r.statusChunk(ctx, asked[:n])
		if err != nil {
			return nil, err
		}
		out = append(out, got...)
		asked = asked[n:]
	}
	return out, nil
}

func (r *Reader) statusChunk(ctx context.Context, files []File) ([]FileStatus, error) {
	type ref struct {
		Library string `json:"library"`
		Path    string `json:"path"`
	}
	refs := make([]ref, len(files))
	for i, f := range files {
		refs[i] = ref(f)
	}
	body, err := json.Marshal(map[string]any{"paths": refs})
	if err != nil {
		return nil, errors.New("cannot encode the request")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, r.base+"/files/status", bytes.NewReader(body))
	if err != nil {
		return nil, errors.New("the subfit URL is not valid")
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := r.do(req)
	if err != nil {
		return nil, err
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 1<<16))
		return nil, &ErrStatus{Code: resp.StatusCode}
	}
	var answer struct {
		Files []struct {
			Library     string `json:"library"`
			Path        string `json:"path"`
			State       string `json:"state"`
			Reason      string `json:"reason"`
			ProcessedAt string `json:"processed_at"`
		} `json:"files"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 16<<20)).Decode(&answer); err != nil {
		return nil, errors.New("subfit's answer is not what marquee expects")
	}
	var out []FileStatus
	for _, f := range answer.Files {
		switch f.State {
		case "synced", "flagged", "skipped", "pending":
		default:
			continue
		}
		s := FileStatus{File: File{f.Library, f.Path}, State: f.State, Reason: f.Reason}
		if t, err := time.Parse(time.RFC3339, f.ProcessedAt); err == nil {
			s.ProcessedAt = t
		}
		out = append(out, s)
	}
	return out, nil
}

// Ping asks subfit's /healthz. It returns *ErrUnhealthy when subfit answers
// 503 with problems, and an error that holds neither the address nor
// anything subfit said otherwise.
func (r *Reader) Ping(ctx context.Context) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, r.base+"/healthz", nil)
	if err != nil {
		return errors.New("the subfit URL is not valid")
	}
	resp, err := r.do(req)
	if err != nil {
		return err
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode == http.StatusOK {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 1<<16))
		return nil
	}
	var answer struct {
		Problems []string `json:"problems"`
	}
	if resp.StatusCode == http.StatusServiceUnavailable &&
		json.NewDecoder(io.LimitReader(resp.Body, 1<<16)).Decode(&answer) == nil && len(answer.Problems) > 0 {
		return &ErrUnhealthy{Problems: answer.Problems}
	}
	return &ErrStatus{Code: resp.StatusCode}
}

// do sends a request; its errors never hold the address.
func (r *Reader) do(req *http.Request) (*http.Response, error) {
	resp, err := r.client.Do(req)
	if err != nil {
		var timeout interface{ Timeout() bool }
		if errors.As(err, &timeout) && timeout.Timeout() {
			return nil, context.DeadlineExceeded
		}
		if ctxErr := req.Context().Err(); ctxErr != nil {
			return nil, ctxErr
		}
		return nil, errors.New("subfit is not reachable")
	}
	return resp, nil
}
