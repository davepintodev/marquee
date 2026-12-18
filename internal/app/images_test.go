package app_test

import (
	"bytes"
	"fmt"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/davepintodev/marquee/internal/app"
	"github.com/davepintodev/marquee/internal/tmdbfake"
)

func TestAPosterOrBackdropCanBeAskedForInASmallerTMDBSize(t *testing.T) {
	parallelService(t)
	tm := newTMDB(t)
	s := startReal(t, tm)
	for _, c := range []struct{ path, tmdb string }{
		{"/api/images/poster/movie-438631?w=w185", "/t/p/w185/dune-p.jpg"},
		{"/api/images/poster/movie-438631?w=w342", "/t/p/w342/dune-p.jpg"},
		{"/api/images/poster/movie-438631?w=w500", "/t/p/w500/dune-p.jpg"},
		{"/api/images/poster/movie-438631", "/t/p/w500/dune-p.jpg"},
		{"/api/images/backdrop/movie-438631?w=w780", "/t/p/w780/dune-b.jpg"},
		{"/api/images/backdrop/movie-438631?w=w1280", "/t/p/w1280/dune-b.jpg"},
	} {
		before := tm.Hits(c.tmdb)
		r := s.call("GET", c.path, "")
		if r.status != 200 || r.header.Get("Content-Type") != "image/jpeg" {
			t.Errorf("%s: %d %s", c.path, r.status, r.body)
			continue
		}
		if before == 0 && tm.Hits(c.tmdb) != 1 {
			t.Errorf("%s: TMDB was not asked for %s", c.path, c.tmdb)
		}
		if cc := r.header.Get("Cache-Control"); cc != "public, max-age=31536000, immutable" {
			t.Errorf("%s: Cache-Control %q", c.path, cc)
		}
		if r.header.Get("ETag") == "" {
			t.Errorf("%s: no ETag", c.path)
		}
	}
	if n := tm.Hits("/t/p/w500/"); n != 1 {
		t.Errorf("the default size is the w500 already cached, but TMDB saw %d fetches", n)
	}
	for _, p := range []string{
		"/api/images/poster/movie-438631?w=w780",
		"/api/images/backdrop/movie-438631?w=w342",
		"/api/images/poster/movie-438631?w=original",
		"/api/images/poster/movie-438631?w=",
		"/api/images/poster/movie-438631?w=w185&w=w342",
		"/api/images/poster/movie-99?w=w9999",
	} {
		if r := s.bad("GET", p, ""); r.status != 400 {
			t.Errorf("%s: %d, want 400", p, r.status)
		}
	}
}

func TestAnImagesETagIsStableAndAnswersARevalidationWithNotModified(t *testing.T) {
	parallelService(t)
	tm := newTMDB(t)
	s := startReal(t, tm)
	poster := s.call("GET", "/api/images/poster/movie-438631?w=w342", "")
	again := s.call("GET", "/api/images/poster/movie-438631?w=w342", "")
	other := s.call("GET", "/api/images/poster/movie-438631?w=w185", "")
	tag := poster.header.Get("ETag")
	if len(tag) < 3 || tag[0] != '"' || tag != again.header.Get("ETag") {
		t.Fatalf("want one strong ETag for one image: %q then %q", tag, again.header.Get("ETag"))
	}
	if tag == other.header.Get("ETag") {
		t.Error("two sizes of one image must not share an ETag")
	}
	req, _ := http.NewRequest("GET", s.base+"/api/images/poster/movie-438631?w=w342", nil)
	req.Header.Set("If-None-Match", tag)
	if tok := s.env["MARQUEE_API_TOKEN"]; tok != "" {
		req.Header.Set("Authorization", "Bearer "+tok)
	}
	resp, err := s.client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusNotModified {
		t.Errorf("revalidation: %d", resp.StatusCode)
	}
	placeholder := s.call("GET", "/api/images/poster/movie-99", "")
	if cc := placeholder.header.Get("Cache-Control"); cc == "public, max-age=31536000, immutable" {
		t.Error("a placeholder may turn into a real poster, so it is not immutable")
	}
}

func TestColdPosterAndBackdropRequestsForAnUnseenTitleAskTMDBForItOnce(t *testing.T) {
	parallelService(t)
	tm := newTMDB(t)
	tm.Script("/3/movie/7", tmdbfake.Step{Delay: 300 * time.Millisecond})
	s := startReal(t, tm)
	var wg sync.WaitGroup
	for _, kind := range []string{"poster", "backdrop", "poster", "backdrop"} {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if r := s.call("GET", "/api/images/"+kind+"/movie-7", ""); r.status != 200 {
				t.Errorf("%s: %d %s", kind, r.status, r.body)
			}
		}()
	}
	wg.Wait()
	if n := tm.Hits("/3/movie/7"); n != 1 {
		t.Errorf("TMDB was asked about the title %d times", n)
	}
}

func TestAFullImageCacheIsTrimmedInTheBackgroundWithoutLosingNewImages(t *testing.T) {
	parallelService(t)
	const (
		old      = 2000
		oldSize  = 1 << 10
		maxBytes = 1 << 20
		fresh    = 20
	)
	tm := newTMDB(t)
	for i := range fresh {
		tm.Add(tmdbfake.Title{Kind: "movie", ID: 9000 + i, Name: fmt.Sprintf("Fresh %d", i), Date: "2020-01-01", Poster: fmt.Sprintf("/fresh-%d.jpg", i)})
	}
	var images string
	prep := func(env map[string]string) {
		images = filepath.Join(env["MARQUEE_DATA_DIR"], "images")
		dir := filepath.Join(images, "w500")
		if err := os.MkdirAll(dir, 0o750); err != nil {
			t.Fatal(err)
		}
		long := time.Now().Add(-24 * time.Hour)
		body := bytes.Repeat([]byte{1}, oldSize)
		for i := range old {
			p := filepath.Join(dir, fmt.Sprintf("old-%04d.jpg", i))
			if err := os.WriteFile(p, body, 0o600); err != nil {
				t.Fatal(err)
			}
			_ = os.Chtimes(p, long, long)
		}
	}
	s := startRealWith(t, tm, "", prep, func(o *app.Options) { o.ImageCacheBytes = maxBytes })

	var wg sync.WaitGroup
	for i := range fresh {
		wg.Add(1)
		go func() {
			defer wg.Done()
			r := s.call("GET", fmt.Sprintf("/api/images/poster/movie-%d", 9000+i), "")
			if r.status != 200 || !bytes.Equal(r.body, tmdbfake.ImageBytes(fmt.Sprintf("/fresh-%d.jpg", i))) {
				t.Errorf("poster %d: %d", i, r.status)
			}
		}()
	}
	wg.Wait()

	deadline := time.Now().Add(10 * time.Second)
	for {
		total, files := cacheUsage(t, images)
		if total <= maxBytes {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("the cache still holds %d bytes in %d files, over %d", total, files, maxBytes)
		}
		time.Sleep(20 * time.Millisecond)
	}
	before := tm.Hits("/t/p/")
	for i := range fresh {
		s.call("GET", fmt.Sprintf("/api/images/poster/movie-%d", 9000+i), "")
	}
	if n := tm.Hits("/t/p/") - before; n != 0 {
		t.Errorf("trimming took %d of the newest posters instead of the oldest files", n)
	}
}

func cacheUsage(t *testing.T, dir string) (total int64, files int) {
	t.Helper()
	_ = filepath.WalkDir(dir, func(_ string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return nil
		}
		if info, err := d.Info(); err == nil {
			total += info.Size()
			files++
		}
		return nil
	})
	return total, files
}
