package metadata

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"sync"
	"testing"
	"time"
)

const testImageBytes = 4 << 10

func fourKiB(context.Context, string, string) (io.ReadCloser, error) {
	return io.NopCloser(bytes.NewReader(bytes.Repeat([]byte{2}, testImageBytes))), nil
}

type tracedCache struct {
	*Images
	release func()
	idle    chan struct{}
}

// heldCache starts a cache over dir and returns once its first eviction
// has walked the cache and is held there until release.
func heldCache(t *testing.T, dir string, maxBytes int64) tracedCache {
	t.Helper()
	entered, held := make(chan struct{}), make(chan struct{})
	var first, once sync.Once
	c := tracedCache{release: func() { once.Do(func() { close(held) }) }, idle: make(chan struct{}, 16)}
	c.Images = newImages(dir, maxBytes, fourKiB, func(e string) {
		switch e {
		case "walked":
			first.Do(func() { close(entered); <-held })
		case "idle":
			c.idle <- struct{}{}
		}
	})
	t.Cleanup(func() { c.release(); c.Close() })
	select {
	case <-entered:
	case <-time.After(5 * time.Second):
		t.Fatal("the first eviction never walked the cache")
	}
	return c
}

func waitFor(t *testing.T, ch <-chan struct{}, what string) {
	t.Helper()
	select {
	case <-ch:
	case <-time.After(5 * time.Second):
		t.Fatal(what)
	}
}

func openAll(t *testing.T, img *Images, n int) {
	t.Helper()
	errs := make(chan error, n)
	for i := range n {
		go func() {
			f, err := img.Open(context.Background(), "w500", fmt.Sprintf("/fresh-%d.jpg", i))
			if err == nil {
				_ = f.Close()
			}
			errs <- err
		}()
	}
	for range n {
		select {
		case err := <-errs:
			if err != nil {
				t.Fatal(err)
			}
		case <-time.After(5 * time.Second):
			t.Fatal("Open waited for the cache walk")
		}
	}
}

func seedOld(t *testing.T, dir string, files, size int) {
	t.Helper()
	seed := filepath.Join(dir, "w500")
	if err := os.MkdirAll(seed, 0o750); err != nil {
		t.Fatal(err)
	}
	long := time.Now().Add(-time.Hour)
	for i := range files {
		p := filepath.Join(seed, fmt.Sprintf("old-%04d.jpg", i))
		if err := os.WriteFile(p, bytes.Repeat([]byte{1}, size), 0o600); err != nil {
			t.Fatal(err)
		}
		_ = os.Chtimes(p, long, long)
	}
}

func TestOpenNeverWaitsForTheCacheWalk(t *testing.T) {
	t.Parallel()
	c := heldCache(t, t.TempDir(), 32<<10)
	openAll(t, c.Images, 20)
}

func TestImagesWrittenDuringAWalkCountTowardTheBound(t *testing.T) {
	t.Parallel()
	const maxBytes = 64 << 10
	dir := t.TempDir()
	seedOld(t, dir, 15, testImageBytes)
	c := heldCache(t, dir, maxBytes)
	openAll(t, c.Images, 5)
	c.release()
	waitFor(t, c.idle, "the trimmer never went idle")

	if n := usage(dir); n > maxBytes {
		t.Fatalf("the trimmer went idle with the cache at %d bytes, over %d", n, maxBytes)
	}
	for i := range 5 {
		if _, err := os.Stat(c.file("w500", fmt.Sprintf("/fresh-%d.jpg", i))); err != nil {
			t.Errorf("a new image went before the old ones: %v", err)
		}
	}
}

func TestAnImageEvictedAsSoonAsItIsWrittenIsStillServed(t *testing.T) {
	t.Parallel()
	idle, evicted := make(chan struct{}, 16), make(chan struct{}, 16)
	img := newImages(t.TempDir(), 1<<10, fourKiB, func(e string) {
		switch e {
		case "idle":
			idle <- struct{}{}
		case "evicted":
			evicted <- struct{}{}
		case "kicked":
			waitFor(t, evicted, "the kick never ran an eviction")
		}
	})
	t.Cleanup(img.Close)
	waitFor(t, idle, "the first eviction never finished")
	<-evicted

	f, err := img.Open(context.Background(), "w500", "/big.jpg")
	if err != nil {
		t.Fatalf("an image larger than the whole cache: %v", err)
	}
	defer func() { _ = f.Close() }()
	if b, _ := io.ReadAll(f); len(b) != testImageBytes {
		t.Errorf("read %d bytes, want %d", len(b), testImageBytes)
	}
}

func TestOpenUnderTheBoundSendsNoKick(t *testing.T) {
	t.Parallel()
	var mu sync.Mutex
	var events []string
	img := newImages(t.TempDir(), DefaultCacheBytes, fourKiB, func(e string) {
		mu.Lock()
		defer mu.Unlock()
		events = append(events, e)
	})
	t.Cleanup(img.Close)

	f, err := img.Open(context.Background(), "w500", "/small.jpg")
	if err != nil {
		t.Fatal(err)
	}
	_ = f.Close()

	mu.Lock()
	defer mu.Unlock()
	if slices.Contains(events, "kicked") {
		t.Errorf("an Open under the bound recorded a kick: %v", events)
	}
}

func usage(dir string) (total int64) {
	_ = filepath.WalkDir(dir, func(_ string, d fs.DirEntry, err error) error {
		if err == nil && !d.IsDir() {
			if info, err := d.Info(); err == nil {
				total += info.Size()
			}
		}
		return nil
	})
	return total
}
