package download_test

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/davepintodev/marquee/internal/config"
	"github.com/davepintodev/marquee/internal/debridfake"
	"github.com/davepintodev/marquee/internal/download"
)

func fast(o download.Options) download.Options {
	if o.StallTimeout == 0 {
		o.StallTimeout = 2 * time.Second
	}
	o.RateLimitWait, o.MaxRateLimitWait = 10*time.Millisecond, 50*time.Millisecond
	o.GrowEvery, o.ConnStagger, o.SaveEvery = 100*time.Millisecond, time.Nanosecond, 20*time.Millisecond
	o.ProgressEvery, o.RetryUnit, o.MinSteal = 10*time.Millisecond, time.Millisecond, 16<<10
	return o
}

func req(url, dest string) download.Request {
	return download.Request{URL: config.Secret(url), Dest: dest}
}

func gone(t *testing.T, paths ...string) {
	t.Helper()
	for _, p := range paths {
		if _, err := os.Stat(p); !errors.Is(err, os.ErrNotExist) {
			t.Errorf("%s should not exist (stat error: %v)", p, err)
		}
	}
}

func TestDownloadFollowsTheRedirectAndWritesTheWholeFile(t *testing.T) {
	t.Parallel()
	cdn := debridfake.New()
	defer cdn.Close()
	data := debridfake.MKV(600 << 10)
	url := cdn.Add("a.mkv", debridfake.File{Data: data})
	dest := filepath.Join(t.TempDir(), "a.part")

	var lastDone, lastTotal atomic.Int64
	r := req(url, dest)
	r.Progress = func(done, total int64) { lastDone.Store(done); lastTotal.Store(total) }
	res, err := download.NewHTTP(fast(download.Options{Connections: 4})).Download(context.Background(), r)
	if err != nil {
		t.Fatal(err)
	}
	got, _ := os.ReadFile(dest)
	if !bytes.Equal(got, data) || res.Size != int64(len(data)) {
		t.Fatalf("downloaded %d bytes (result %d), want the %d served", len(got), res.Size, len(data))
	}
	if lastDone.Load() != int64(len(data)) || lastTotal.Load() != int64(len(data)) {
		t.Errorf("last progress = %d of %d", lastDone.Load(), lastTotal.Load())
	}
	probes := 0
	for _, q := range cdn.Requests() {
		if q.Probe {
			probes++
		}
	}
	if probes == 0 {
		t.Error("the server never saw the one-byte range request that resolves the redirect")
	}
	gone(t, dest+".plan")
}

func TestDownloadWorksWithoutRangeSupport(t *testing.T) {
	t.Parallel()
	cdn := debridfake.New()
	defer cdn.Close()
	data := debridfake.MKV(300 << 10)
	url := cdn.Add("a.mkv", debridfake.File{Data: data, NoRanges: true})
	dest := filepath.Join(t.TempDir(), "a.part")
	if _, err := download.NewHTTP(fast(download.Options{})).Download(context.Background(), req(url, dest)); err != nil {
		t.Fatal(err)
	}
	if got, _ := os.ReadFile(dest); !bytes.Equal(got, data) {
		t.Fatalf("single-stream download wrote %d bytes, want %d", len(got), len(data))
	}
}

func fails(t *testing.T, err error, want download.Reason) *download.Failure {
	t.Helper()
	f, ok := download.AsFailure(err)
	if !ok {
		t.Fatalf("err = %v, want a *Failure with reason %q", err, want)
	}
	if f.Reason != want {
		t.Fatalf("reason = %q (%s), want %q", f.Reason, f.Detail, want)
	}
	if strings.Contains(f.Detail, "SECRET") || strings.Contains(err.Error(), "SECRET") {
		t.Errorf("the failure text leaks a link: %q", f.Detail)
	}
	return f
}

func TestStalledTransferFailsAndLeavesNothing(t *testing.T) {
	t.Parallel()
	cdn := debridfake.New()
	defer cdn.Close()
	url := cdn.Add("a.mkv", debridfake.File{Data: debridfake.MKV(400 << 10), StallAt: 100 << 10})
	dest := filepath.Join(t.TempDir(), "a.part")
	start := time.Now()
	_, err := download.NewHTTP(fast(download.Options{StallTimeout: 200 * time.Millisecond, Connections: 1})).Download(context.Background(), req(url, dest))
	_ = fails(t, err, download.ReasonStalled)
	if time.Since(start) > 5*time.Second {
		t.Errorf("a stalled transfer took %s to fail", time.Since(start))
	}
	gone(t, dest, dest+".plan")
}

func TestPermanentlyStalledRangeFailsAfterRetries(t *testing.T) {
	t.Parallel()
	cdn := debridfake.New()
	defer cdn.Close()
	url := cdn.Add("a.mkv", debridfake.File{Data: debridfake.MKV(800 << 10), StallAt: 300 << 10})
	dest := filepath.Join(t.TempDir(), "a.part")
	_, err := download.NewHTTP(fast(download.Options{StallTimeout: 300 * time.Millisecond, Connections: 4})).Download(context.Background(), req(url, dest))
	_ = fails(t, err, download.ReasonStalled)
	gone(t, dest, dest+".plan")
}

func TestOneStalledRangeRetriesFromTheLastWrittenByte(t *testing.T) {
	data := debridfake.MKV(2 << 20)
	var retried atomic.Bool
	cdn := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.Header.Get("Range") {
		case "bytes=0-1048575":
			w.Header().Set("Content-Range", fmt.Sprintf("bytes 0-1048575/%d", len(data)))
			w.Header().Set("Content-Length", "1048576")
			w.WriteHeader(http.StatusPartialContent)
			_, _ = w.Write(data[:32<<10])
			_ = http.NewResponseController(w).Flush()
			<-r.Context().Done()
			return
		default:
			if strings.HasPrefix(r.Header.Get("Range"), "bytes=32768-") {
				retried.Store(true)
			}
			http.ServeContent(w, r, "ranged.mkv", time.Time{}, bytes.NewReader(data))
		}
	}))
	defer cdn.Close()

	ctx, cancel := context.WithTimeout(t.Context(), 12*time.Second)
	defer cancel()
	dest := filepath.Join(t.TempDir(), "ranged.part")
	opts := fast(download.Options{Connections: 2, StallTimeout: time.Second})
	if _, err := download.NewHTTP(opts).Download(ctx, req(cdn.URL, dest)); err != nil {
		t.Fatalf("the download failed before its stalled range could recover: %v", err)
	}
	if !retried.Load() {
		t.Error("the stalled range did not resume at the last written byte")
	}
	if got, err := os.ReadFile(dest); err != nil || !bytes.Equal(got, data) {
		t.Fatalf("the retried download differs from the source: %v", err)
	}
}

func TestRangeThatTricklesThenStallsFailsOnTheThirdAttempt(t *testing.T) {
	data := debridfake.MKV(256 << 10)
	var attempts atomic.Int32
	cdn := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Range") == "bytes=0-0" {
			http.ServeContent(w, r, "ranged.mkv", time.Time{}, bytes.NewReader(data))
			return
		}
		attempt := int(attempts.Add(1))
		start := attempt - 1
		if r.Header.Get("Range") != fmt.Sprintf("bytes=%d-%d", start, len(data)-1) {
			t.Errorf("attempt %d requested %q", attempt, r.Header.Get("Range"))
		}
		w.Header().Set("Content-Range", fmt.Sprintf("bytes %d-%d/%d", start, len(data)-1, len(data)))
		w.Header().Set("Content-Length", fmt.Sprint(len(data)-start))
		w.WriteHeader(http.StatusPartialContent)
		_, _ = w.Write(data[start:attempt])
		_ = http.NewResponseController(w).Flush()
		<-r.Context().Done()
	}))
	defer cdn.Close()

	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	dest := filepath.Join(t.TempDir(), "ranged.part")
	opts := fast(download.Options{Connections: 1, StallTimeout: 100 * time.Millisecond})
	_, err := download.NewHTTP(opts).Download(ctx, req(cdn.URL, dest))
	_ = fails(t, err, download.ReasonStalled)
	if got := attempts.Load(); got != 3 {
		t.Errorf("issued %d transfer requests, want 3", got)
	}
}

func TestRangeThatProgressesBetweenStallsCompletes(t *testing.T) {
	t.Parallel()
	const chunk = 300 << 10
	data := debridfake.MKV(4 * chunk)
	var attempts, probes atomic.Int32
	cdn := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Range") == "bytes=0-0" {
			probes.Add(1)
			http.ServeContent(w, r, "ranged.mkv", time.Time{}, bytes.NewReader(data))
			return
		}
		attempt := int(attempts.Add(1))
		start := (attempt - 1) * chunk
		if r.Header.Get("Range") != fmt.Sprintf("bytes=%d-%d", start, len(data)-1) {
			t.Errorf("attempt %d requested %q", attempt, r.Header.Get("Range"))
		}
		w.Header().Set("Content-Range", fmt.Sprintf("bytes %d-%d/%d", start, len(data)-1, len(data)))
		w.Header().Set("Content-Length", fmt.Sprint(len(data)-start))
		w.WriteHeader(http.StatusPartialContent)
		if attempt > 3 {
			_, _ = w.Write(data[start:])
			return
		}
		_, _ = w.Write(data[start : start+chunk])
		_ = http.NewResponseController(w).Flush()
		<-r.Context().Done()
	}))
	defer cdn.Close()

	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	dest := filepath.Join(t.TempDir(), "ranged.part")
	opts := fast(download.Options{Connections: 1, StallTimeout: 100 * time.Millisecond})
	if _, err := download.NewHTTP(opts).Download(ctx, req(cdn.URL, dest)); err != nil {
		t.Fatalf("a range that kept progressing between stalls failed: %v", err)
	}
	if got, err := os.ReadFile(dest); err != nil || !bytes.Equal(got, data) {
		t.Fatalf("the download differs from the source: %v", err)
	}
	if got := attempts.Load(); got != 4 {
		t.Errorf("issued %d transfer requests, want 4", got)
	}
	if got := probes.Load(); got < 2 {
		t.Errorf("resolved the link %d times, want a re-resolve after a stall", got)
	}
}

func TestSlowReadsKeepARangeAliveWhileTheWriteBufferFills(t *testing.T) {
	cdn := debridfake.New()
	defer cdn.Close()
	data := debridfake.MKV(400 << 10)
	url := cdn.Add("paced.mkv", debridfake.File{Data: data, Pace: 60 * time.Millisecond})
	dest := filepath.Join(t.TempDir(), "paced.part")
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	opts := fast(download.Options{Connections: 1, StallTimeout: 250 * time.Millisecond, MaxRetries: 1})
	if _, err := download.NewHTTP(opts).Download(ctx, req(url, dest)); err != nil {
		t.Fatalf("slow reads were mistaken for a stall: %v", err)
	}
	if got, err := os.ReadFile(dest); err != nil || !bytes.Equal(got, data) {
		t.Fatalf("the download differs from the source: %v", err)
	}
	for _, request := range cdn.Requests() {
		if !request.Probe && request.RangeStart > 0 {
			t.Fatal("the connection retried a steadily moving range")
		}
	}
}

func TestTruncatedTransferFailsWithSizeMismatch(t *testing.T) {
	t.Parallel()
	cdn := debridfake.New()
	defer cdn.Close()
	url := cdn.Add("a.mkv", debridfake.File{Data: debridfake.MKV(400 << 10), TruncateAt: 200 << 10})
	dest := filepath.Join(t.TempDir(), "a.part")
	_, err := download.NewHTTP(fast(download.Options{Connections: 2, MaxRetries: 3})).Download(context.Background(), req(url, dest))
	_ = fails(t, err, download.ReasonSizeMismatch)
	gone(t, dest, dest+".plan")
}

func TestTruncatedSingleStreamFailsWithSizeMismatch(t *testing.T) {
	t.Parallel()
	cdn := debridfake.New()
	defer cdn.Close()
	url := cdn.Add("a.mkv", debridfake.File{Data: debridfake.MKV(400 << 10), TruncateAt: 200 << 10, NoRanges: true})
	dest := filepath.Join(t.TempDir(), "a.part")
	_, err := download.NewHTTP(fast(download.Options{})).Download(context.Background(), req(url, dest))
	_ = fails(t, err, download.ReasonSizeMismatch)
	gone(t, dest)
}

func TestReleaseSizeFarFromTheServersFails(t *testing.T) {
	t.Parallel()
	cdn := debridfake.New()
	defer cdn.Close()
	url := cdn.Add("a.mkv", debridfake.File{Data: debridfake.MKV(100 << 10)})
	dest := filepath.Join(t.TempDir(), "a.part")
	r := req(url, dest)
	r.ReleaseSize = 10 << 20
	_, err := download.NewHTTP(fast(download.Options{})).Download(context.Background(), r)
	_ = fails(t, err, download.ReasonSizeMismatch)
	if n := cdn.MaxConcurrent("a.mkv"); n != 0 {
		t.Errorf("the file was fetched (%d streams) although its size was already wrong", n)
	}
}

func TestReleaseSizeOffByOneByteFailsBeforeTransfer(t *testing.T) {
	t.Parallel()
	data := debridfake.MKV(100 << 10)
	for _, tc := range []struct {
		name    string
		listed  int64
		wantErr bool
	}{
		{"one byte more", int64(len(data)) + 1, true},
		{"one byte less", int64(len(data)) - 1, true},
		{"a tenth of a percent off", int64(len(data)) * 1001 / 1000, true},
		{"exact", int64(len(data)), false},
		{"unknown", 0, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			cdn := debridfake.New()
			defer cdn.Close()
			url := cdn.Add("a.mkv", debridfake.File{Data: data})
			dest := filepath.Join(t.TempDir(), "a.part")
			r := req(url, dest)
			r.ReleaseSize = tc.listed
			_, err := download.NewHTTP(fast(download.Options{})).Download(context.Background(), r)
			if !tc.wantErr {
				if err != nil {
					t.Fatalf("download: %v", err)
				}
				return
			}
			_ = fails(t, err, download.ReasonSizeMismatch)
			if n := cdn.MaxConcurrent("a.mkv"); n != 0 {
				t.Errorf("the file was fetched (%d streams) although its size was wrong", n)
			}
			gone(t, dest, dest+".plan")
		})
	}
}

func TestUnknownPlaybackLinkFailsAsSourceDown(t *testing.T) {
	t.Parallel()
	cdn := debridfake.New()
	defer cdn.Close()
	url := cdn.Add("a.mkv", debridfake.File{Data: debridfake.MKV(1 << 10)})
	url = strings.Replace(url, "a.mkv", "missing.mkv", 1)
	_, err := download.NewHTTP(fast(download.Options{})).Download(context.Background(), req(url, filepath.Join(t.TempDir(), "a.part")))
	f := fails(t, err, download.ReasonSourceDown)
	if !strings.Contains(f.Detail, "404") {
		t.Errorf("detail %q does not say what the server answered", f.Detail)
	}
}

func TestUnreachableServerFailsAsSourceDownWithoutTheLink(t *testing.T) {
	t.Parallel()
	cdn := debridfake.New()
	url := cdn.Add("a.mkv", debridfake.File{Data: debridfake.MKV(1 << 10)})
	cdn.Close()
	_, err := download.NewHTTP(fast(download.Options{})).Download(context.Background(), req(url, filepath.Join(t.TempDir(), "a.part")))
	_ = fails(t, err, download.ReasonSourceDown)
}

func TestCancelKeepsProgressAndTheNextRunResumes(t *testing.T) {
	t.Parallel()
	cdn := debridfake.New()
	defer cdn.Close()
	data := debridfake.MKV(1 << 20)
	url := cdn.Add("a.mkv", debridfake.File{Data: data, Pace: 5 * time.Millisecond})
	dest := filepath.Join(t.TempDir(), "a.part")
	d := download.NewHTTP(fast(download.Options{Connections: 2}))

	ctx, cancel := context.WithCancel(context.Background())
	r := req(url, dest)
	r.Progress = func(done, _ int64) {
		if done >= 300<<10 {
			cancel()
		}
	}
	_, err := d.Download(ctx, r)
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("interrupted download returned %v, want context.Canceled", err)
	}
	if _, ok := download.AsFailure(err); ok {
		t.Fatal("an interrupted download must not look like a failure")
	}
	for _, p := range []string{dest, dest + ".plan"} {
		if _, err := os.Stat(p); err != nil {
			t.Fatalf("an interrupted download must keep %s: %v", p, err)
		}
	}

	before := len(cdn.Requests())
	if _, err := d.Download(context.Background(), req(url, dest)); err != nil {
		t.Fatal(err)
	}
	if got, _ := os.ReadFile(dest); !bytes.Equal(got, data) {
		t.Fatal("the resumed file differs from the served one")
	}
	low := int64(-1)
	for _, q := range cdn.Requests()[before:] {
		if !q.Probe && q.RangeStart >= 0 && (low < 0 || q.RangeStart < low) {
			low = q.RangeStart
		}
	}
	if low <= 0 {
		t.Errorf("the second run's lowest range start is %d; it should resume past the start, not refetch it", low)
	}
}

func TestRateLimitedServerGetsFewerConnectionsAndTheFileStillArrives(t *testing.T) {
	t.Parallel()
	cdn := debridfake.New()
	defer cdn.Close()
	data := debridfake.MKV(2 << 20)
	url := cdn.Add("a.mkv", debridfake.File{Data: data, Pace: 2 * time.Millisecond})
	cdn.Limit(2, "")
	dest := filepath.Join(t.TempDir(), "a.part")
	if _, err := download.NewHTTP(fast(download.Options{Connections: 6, MaxRetries: 20})).Download(context.Background(), req(url, dest)); err != nil {
		t.Fatal(err)
	}
	if got, _ := os.ReadFile(dest); !bytes.Equal(got, data) {
		t.Fatal("file differs after rate limiting")
	}
	rejected := 0
	for _, q := range cdn.Requests() {
		if q.Status == 429 {
			rejected++
		}
	}
	if rejected == 0 {
		for _, q := range cdn.Requests() {
			t.Logf("%+v", q)
		}
		t.Error("the fake never answered 429; the test proves nothing")
	}
}

// openCounter counts on the client side because the fake's handler outlives
// a closed body (a stolen range, a closed connection the server has not yet
// noticed), so its own count can show an 11th stream the client never held.
type openCounter struct {
	rt        http.RoundTripper
	cur, peak atomic.Int64
}

func (c *openCounter) RoundTrip(r *http.Request) (*http.Response, error) {
	n := c.cur.Add(1)
	for p := c.peak.Load(); n > p && !c.peak.CompareAndSwap(p, n); p = c.peak.Load() {
	}
	resp, err := c.rt.RoundTrip(r)
	if err != nil {
		c.cur.Add(-1)
		return nil, err
	}
	resp.Body = &closeCounter{ReadCloser: resp.Body, c: c}
	return resp, nil
}

type closeCounter struct {
	io.ReadCloser
	c    *openCounter
	once sync.Once
}

func (b *closeCounter) Close() error {
	b.once.Do(func() { b.c.cur.Add(-1) })
	return b.ReadCloser.Close()
}

func TestNeverMoreThanTenConnectionsPerFile(t *testing.T) {
	t.Parallel()
	cdn := debridfake.New()
	defer cdn.Close()
	data := debridfake.MKV(4 << 20)
	url := cdn.Add("a.mkv", debridfake.File{Data: data, Pace: 3 * time.Millisecond})
	dest := filepath.Join(t.TempDir(), "a.part")
	tr := http.DefaultTransport.(*http.Transport).Clone()
	tr.MaxIdleConnsPerHost = 2 * download.MaxConnections
	defer tr.CloseIdleConnections()
	counter := &openCounter{rt: tr}
	opt := fast(download.Options{Connections: 25, Transport: counter})
	if _, err := download.NewHTTP(opt).Download(context.Background(), req(url, dest)); err != nil {
		t.Fatal(err)
	}
	if n := counter.peak.Load(); n > download.MaxConnections || n < 2 {
		t.Errorf("%d concurrent requests for one file, want between 2 and %d", n, download.MaxConnections)
	}
}

func TestResumeReportsImmediatelyAndOpensAllTenRangesWithinHalfASecond(t *testing.T) {
	cdn := debridfake.New()
	defer cdn.Close()
	const name = "ranged.mkv"
	url := cdn.Add(name, debridfake.File{Data: debridfake.MKV(12 << 20), HoldAt: 1 << 20})
	d := download.NewHTTP(download.Options{ProgressEvery: time.Hour})
	r := req(url, filepath.Join(t.TempDir(), name))

	start := func() (context.CancelFunc, <-chan error, <-chan int64) {
		ctx, cancel := context.WithCancel(t.Context())
		t.Cleanup(cancel)
		stopped, progress := make(chan error, 1), make(chan int64, 2)
		request := r
		request.Progress = func(done, _ int64) { progress <- done }
		go func() {
			_, err := d.Download(ctx, request)
			stopped <- err
		}()
		return cancel, stopped, progress
	}
	cancel, stopped, _ := start()
	timeout := time.After(4 * time.Second)
	for cdn.Streaming() < download.MaxConnections {
		select {
		case <-timeout:
			t.Fatal("the first transfer did not open all ranges")
		case <-time.After(5 * time.Millisecond):
		}
	}
	cancel()
	if err := <-stopped; !errors.Is(err, context.Canceled) {
		t.Fatalf("pause returned %v", err)
	}

	before := len(cdn.Requests())
	deadline := time.After(500 * time.Millisecond)
	cancel, stopped, progress := start()
	select {
	case <-progress:
	case <-deadline:
		t.Fatal("resume did not report progress at startup")
	}
	for cdn.Streaming() < download.MaxConnections {
		select {
		case <-deadline:
			t.Fatal("resume did not reach ten ranges within 500 ms")
		case <-time.After(5 * time.Millisecond):
		}
	}
	cancel()
	if err := <-stopped; !errors.Is(err, context.Canceled) {
		t.Fatalf("second pause returned %v", err)
	}
	for _, q := range cdn.Requests()[before:] {
		if q.Probe || q.Playback {
			t.Fatal("resume probed the playback link again")
		}
	}
}

func TestDiscardSkipsWritingTheResumePlan(t *testing.T) {
	cdn := debridfake.New()
	defer cdn.Close()
	const name = "discard.mkv"
	url := cdn.Add(name, debridfake.File{Data: debridfake.MKV(3 << 20), HoldAt: 1 << 20})
	r := req(url, filepath.Join(t.TempDir(), name))
	r.Discard = func() bool { return true }
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	r.Progress = func(done, _ int64) {
		if done > 0 {
			cancel()
		}
	}
	o := fast(download.Options{Connections: 1})
	o.SaveEvery = time.Hour
	if _, err := download.NewHTTP(o).Download(ctx, r); !errors.Is(err, context.Canceled) {
		t.Fatalf("discard returned %v", err)
	}
	if _, err := os.Stat(r.Dest + ".plan"); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("discard wrote a resume plan: %v", err)
	}
}
