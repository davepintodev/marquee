package main

import (
	"bytes"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"
)

const script = "../../scripts/preview.sh"

// standIn writes an executable shell script into dir.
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

func TestPreviewRunsTheServiceLockedToDryRunAndCleansUpWhenItsGroupEnds(t *testing.T) {
	bins, tmp := t.TempDir(), t.TempDir()
	envDump := filepath.Join(t.TempDir(), "env")
	standIn(t, bins, "smokeserve", `d=${3:?}
mkdir -p "$d"
printf 'MARQUEE_AIOSTREAMS_MANIFEST_URL=http://fake-aio\nMARQUEE_JELLYFIN_URL=http://fake-jf\nMARQUEE_JELLYFIN_KEY=jf\n'
exec sleep 300
`)
	standIn(t, bins, "marquee", "env > "+envDump+"\nexec sleep 300\n")

	cmd := exec.Command("bash", script, "8099")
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
	for _, want := range []string{"MARQUEE_DRY_RUN=true", "MARQUEE_TMDB_KEY=test-key", "MARQUEE_LISTEN=:8099",
		"MARQUEE_AIOSTREAMS_MANIFEST_URL=http://fake-aio", "MARQUEE_JELLYFIN_URL=http://fake-jf"} {
		if !strings.Contains(env, want+"\n") {
			t.Errorf("service environment lacks %s:\n%s", want, env)
		}
	}
	if strings.Contains(env, "MARQUEE_TORBOX") || strings.Contains(env, "MARQUEE_SUBFIT") {
		t.Errorf("service sees TorBox or subfit settings:\n%s", env)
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
