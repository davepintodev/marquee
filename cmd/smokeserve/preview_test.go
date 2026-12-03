package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"
)

const script = "../../scripts/preview.sh"

func standIn(t *testing.T, dir, name, body string) {
	t.Helper()
	if err := os.WriteFile(filepath.Join(dir, name), []byte("#!/bin/sh\n"+body), 0o700); err != nil {
		t.Fatal(err)
	}
}

func TestPreviewWithoutAKeyStopsAndNamesTheSettingAndTheFile(t *testing.T) {
	cmd := exec.Command("bash", script, "8099")
	cmd.Env = []string{"PATH=" + os.Getenv("PATH"), "HOME=" + t.TempDir(), "PREVIEW_NO_BUILD=1"}
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	if err := cmd.Run(); err == nil {
		t.Fatal("preview started without a TMDB key")
	}
	for _, want := range []string{"MARQUEE_TMDB_KEY", "marquee-preview/tmdb-key"} {
		if !strings.Contains(stderr.String(), want) {
			t.Errorf("message %q does not mention %q", stderr.String(), want)
		}
	}
}

func TestPreviewSaysWhenATitleCouldNotBeAdded(t *testing.T) {
	bins := t.TempDir()
	standIn(t, bins, "smokeserve", "printf 'MARQUEE_JELLYFIN_KEY=jf\\n'\nexec sleep 300\n")
	standIn(t, bins, "marquee", "exec sleep 300\n")
	_, port := fakeService(t, http.StatusUnauthorized)
	cmd := exec.Command("bash", script, port)
	var stderr lockedBuffer
	cmd.Stderr = &stderr
	cmd.Env = []string{"PATH=" + os.Getenv("PATH"), "HOME=" + t.TempDir(), "TMPDIR=" + t.TempDir(),
		"MARQUEE_TMDB_KEY=bad-key", "PREVIEW_NO_BUILD=1", "PREVIEW_BIN_DIR=" + bins}
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() { _ = syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL) }()
	waitFor(t, "the seeding to report", func() bool { return strings.Contains(stderr.String(), "seeded 0 titles") })
	if !strings.Contains(stderr.String(), "failed") {
		t.Errorf("no warning for the failed adds:\n%s", stderr.String())
	}
}

func TestPreviewRunsTheServiceLockedToDryRunAndCleansUpWhenItsGroupEnds(t *testing.T) {
	bins, tmp := t.TempDir(), t.TempDir()
	envDump := filepath.Join(t.TempDir(), "env")
	standIn(t, bins, "smokeserve", `d=${3:?}
mkdir -p "$d"
printf 'MARQUEE_AIOSTREAMS_MANIFEST_URL=http://fake-aio\nMARQUEE_JELLYFIN_URL=http://fake-jf\nMARQUEE_JELLYFIN_KEY=jf\n'
exec sleep 300
`)
	standIn(t, bins, "marquee", "env > "+envDump+"\nexec sleep 300\n")

	posts, port := fakeService(t, http.StatusCreated)
	cmd := exec.Command("bash", script, port)
	var stderr lockedBuffer
	cmd.Stderr = &stderr
	cmd.Env = []string{"PATH=" + os.Getenv("PATH"), "HOME=" + t.TempDir(), "TMPDIR=" + tmp,
		"MARQUEE_TMDB_KEY=test-key", "PREVIEW_NO_BUILD=1", "PREVIEW_BIN_DIR=" + bins, "MARQUEE_TORBOX_API_KEY=leak"}
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	waited := make(chan error, 1)
	go func() { waited <- cmd.Wait() }()
	defer func() { _ = syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL) }()

	var dump []byte
	waitFor(t, "the service to start", func() bool {
		dump, _ = os.ReadFile(envDump)
		return len(dump) > 0
	})
	env := string(dump)
	for _, want := range []string{"MARQUEE_DRY_RUN=true", "MARQUEE_TMDB_KEY=test-key", "MARQUEE_LISTEN=:" + port,
		"MARQUEE_AIOSTREAMS_MANIFEST_URL=http://fake-aio", "MARQUEE_JELLYFIN_URL=http://fake-jf"} {
		if !strings.Contains(env, want+"\n") {
			t.Errorf("service environment lacks %s:\n%s", want, env)
		}
	}
	if strings.Contains(env, "MARQUEE_TORBOX") || strings.Contains(env, "MARQUEE_SUBFIT") {
		t.Errorf("service sees TorBox or subfit settings:\n%s", env)
	}
	waitFor(t, "the seeding to report", func() bool { return strings.Contains(stderr.String(), "seeded 10 titles") })
	seen := map[string]bool{}
	for _, b := range posts() {
		var p struct {
			Kind   string `json:"kind"`
			TMDBID int    `json:"tmdbId"`
		}
		if err := json.Unmarshal([]byte(b), &p); err != nil || (p.Kind != "movie" && p.Kind != "series") || p.TMDBID == 0 {
			t.Errorf("seeded title %q is not {kind, tmdbId}", b)
		}
		seen[b] = true
	}
	if len(seen) != 10 {
		t.Errorf("seeded %d distinct titles, want 10", len(seen))
	}
	if want := fmt.Sprintf("preview process group: %d", cmd.Process.Pid); !strings.Contains(stderr.String(), want) {
		t.Errorf("stderr lacks %q:\n%s", want, stderr.String())
	}
	scratch, _ := filepath.Glob(filepath.Join(tmp, "marquee-preview-*"))
	if len(scratch) != 1 {
		t.Fatalf("scratch folders = %v, want one", scratch)
	}
	for _, k := range []string{"MARQUEE_DATA_DIR", "MARQUEE_MOVIES_PATH", "MARQUEE_SERIES_PATH", "MARQUEE_TEMP_PATH"} {
		if !strings.Contains(env, k+"="+scratch[0]+"/") {
			t.Errorf("%s is not inside the scratch folder %s:\n%s", k, scratch[0], env)
		}
	}

	if err := syscall.Kill(-cmd.Process.Pid, syscall.SIGTERM); err != nil {
		t.Fatal(err)
	}
	select {
	case err := <-waited:
		if err == nil || !strings.Contains(err.Error(), "143") {
			t.Errorf("exit = %v, want status 143", err)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("the preview did not stop")
	}
	if _, err := os.Stat(scratch[0]); !os.IsNotExist(err) {
		t.Errorf("scratch folder left behind: %v", err)
	}
	waitFor(t, "the whole process group to end", func() bool {
		return syscall.Kill(-cmd.Process.Pid, 0) == syscall.ESRCH
	})
}

func waitFor(t *testing.T, what string, ok func() bool) {
	t.Helper()
	for deadline := time.Now().Add(10 * time.Second); time.Now().Before(deadline); time.Sleep(50 * time.Millisecond) {
		if ok() {
			return
		}
	}
	t.Fatalf("timed out waiting for %s", what)
}

// fakeService answers what the seeder asks of the service on a free port,
// with status to every title added, and records their bodies.
func fakeService(t *testing.T, status int) (posts func() []string, port string) {
	t.Helper()
	var mu sync.Mutex
	var got []string
	srv := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.URL.Path == "/api/health":
		case r.Method == http.MethodPost && r.URL.Path == "/api/titles":
			var b bytes.Buffer
			_, _ = b.ReadFrom(r.Body)
			mu.Lock()
			got = append(got, b.String())
			mu.Unlock()
			w.WriteHeader(status)
		default:
			http.NotFound(w, r)
		}
	}))
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	srv.Listener = l
	srv.Start()
	t.Cleanup(srv.Close)
	_, port, _ = net.SplitHostPort(l.Addr().String())
	return func() []string { mu.Lock(); defer mu.Unlock(); return append([]string(nil), got...) }, port
}

type lockedBuffer struct {
	mu sync.Mutex
	b  bytes.Buffer
}

func (l *lockedBuffer) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.b.Write(p)
}

func (l *lockedBuffer) String() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.b.String()
}
