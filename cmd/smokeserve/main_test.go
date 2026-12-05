package main

import (
	"bufio"
	"context"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"
)

func TestTheHarnessServesTheRealServiceAndTheFakeTMDBBehindIt(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	out, in := io.Pipe()
	done := make(chan int, 1)
	go func() { done <- run(ctx, []string{"--listen", "127.0.0.1:0", "--dir", t.TempDir()}, in, io.Discard) }()

	line, err := bufio.NewReader(out).ReadString('\n')
	if err != nil {
		t.Fatalf("no ready line: %v", err)
	}
	base := "http://" + strings.TrimSpace(strings.TrimPrefix(line, "listening on "))
	resp, err := http.Get(base + "/api/search?q=dune")
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(resp.Body)
	_ = resp.Body.Close()
	if resp.StatusCode != 200 || !strings.Contains(string(body), `"id":"movie-438631"`) {
		t.Errorf("search = %d %s", resp.StatusCode, body)
	}
	for path, want := range map[string]string{
		"/api/profiles": `"defaultMovieProfile":"tv-safe"`,
		"/api/health":   `"id":"torbox"`,
	} {
		r, err := http.Get(base + path)
		if err != nil {
			t.Fatal(err)
		}
		b, _ := io.ReadAll(r.Body)
		_ = r.Body.Close()
		if r.StatusCode != 200 || !strings.Contains(string(b), want) {
			t.Errorf("%s = %d %s, want %s", path, r.StatusCode, b, want)
		}
	}
	cancel()
	select {
	case code := <-done:
		if code != 0 {
			t.Errorf("exit code %d", code)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("the harness did not stop")
	}
}

// Playwright stops its servers with SIGTERM and a Ctrl-C reaches them as
// SIGINT; either must leave the temp dir as it was.
func TestASignalledHarnessRemovesItsTempFolder(t *testing.T) {
	if testing.Short() {
		t.Skip("builds the binary")
	}
	bin := filepath.Join(t.TempDir(), "smokeserve")
	if out, err := exec.Command("go", "build", "-o", bin, ".").CombinedOutput(); err != nil {
		t.Fatalf("build: %v\n%s", err, out)
	}
	for _, sig := range []syscall.Signal{syscall.SIGTERM, syscall.SIGINT} {
		t.Run(sig.String(), func(t *testing.T) {
			tmp := t.TempDir()
			cmd := exec.Command(bin, "--listen", "127.0.0.1:0")
			cmd.Env = append(os.Environ(), "TMPDIR="+tmp)
			out, err := cmd.StdoutPipe()
			if err != nil {
				t.Fatal(err)
			}
			if err := cmd.Start(); err != nil {
				t.Fatal(err)
			}
			defer func() { _ = cmd.Process.Kill() }()
			if _, err := bufio.NewReader(out).ReadString('\n'); err != nil {
				t.Fatalf("no ready line: %v", err)
			}
			if left, _ := filepath.Glob(filepath.Join(tmp, "marquee-smoke-*")); len(left) != 1 {
				t.Fatalf("temp folders while running = %v, want one", left)
			}
			if err := cmd.Process.Signal(sig); err != nil {
				t.Fatal(err)
			}
			waited := make(chan error, 1)
			go func() { waited <- cmd.Wait() }()
			select {
			case err := <-waited:
				if err != nil {
					t.Errorf("exit: %v", err)
				}
			case <-time.After(10 * time.Second):
				t.Fatal("the harness did not stop")
			}
			if left, _ := filepath.Glob(filepath.Join(tmp, "marquee-smoke-*")); len(left) != 0 {
				t.Errorf("temp folders left = %v", left)
			}
		})
	}
}
