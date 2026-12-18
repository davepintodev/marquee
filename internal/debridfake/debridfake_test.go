package debridfake_test

import (
	"io"
	"net/http"
	"testing"
	"time"

	"github.com/davepintodev/marquee/internal/debridfake"
)

func TestAResponseReadToTheEndIsNoLongerStreaming(t *testing.T) {
	t.Parallel()
	s := debridfake.New()
	t.Cleanup(s.Close)
	url := s.Add("a.mkv", debridfake.File{Data: debridfake.MKV(100 << 10), Pace: 50 * time.Millisecond})
	resp, err := http.Get(url)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = resp.Body.Close() }()
	if _, err := io.Copy(io.Discard, resp.Body); err != nil {
		t.Fatal(err)
	}
	if n := s.Streaming(); n != 0 {
		t.Errorf("%d responses still streaming after the client read the whole body", n)
	}
}

func TestAHeldResponseSendsUpToTheHoldAndNeverFinishes(t *testing.T) {
	t.Parallel()
	s := debridfake.New()
	t.Cleanup(s.Close)
	url := s.Add("a.mkv", debridfake.File{Data: debridfake.MKV(256 << 10), HoldAt: 64 << 10})
	resp, err := http.Get(url)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = resp.Body.Close() }()
	buf := make([]byte, 64<<10)
	if _, err := io.ReadFull(resp.Body, buf); err != nil {
		t.Fatal(err)
	}
	time.Sleep(100 * time.Millisecond)
	if n := s.Streaming(); n != 1 {
		t.Errorf("Streaming = %d while held, want 1", n)
	}
	_ = resp.Body.Close()
	deadline := time.Now().Add(2 * time.Second)
	for s.Streaming() != 0 && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if n := s.Streaming(); n != 0 {
		t.Errorf("Streaming = %d after the client left, want 0", n)
	}
}

func TestAFileReportsItsSizeWhenLargerThanItsDataAndHoldsBeforeTheMissingBytes(t *testing.T) {
	t.Parallel()
	s := debridfake.New()
	t.Cleanup(s.Close)
	url := s.Add("a.mkv", debridfake.File{Data: debridfake.MKV(64 << 10), Size: 3 << 30, HoldAt: 32 << 10})
	req, err := http.NewRequest(http.MethodGet, url, nil)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Range", "bytes=0-0")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	_ = resp.Body.Close()
	if got, want := resp.Header.Get("Content-Range"), "bytes 0-0/3221225472"; got != want {
		t.Errorf("Content-Range = %q, want %q", got, want)
	}
}
