package metadata

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"
)

const testImageBytes = 4 << 10

// heldCache starts a cache over dir whose first walk waits for release.
func heldCache(t *testing.T, dir string, maxBytes int64) (img *Images, release func()) {
	t.Helper()
	held := make(chan struct{})
	var once sync.Once
	release = func() { once.Do(func() { close(held) }) }
	var first sync.Once
	fetch := func(context.Context, string, string) (io.ReadCloser, error) {
		return io.NopCloser(bytes.NewReader(bytes.Repeat([]byte{2}, testImageBytes))), nil
	}
	img = newImages(dir, maxBytes, fetch, func() { first.Do(func() { <-held }) })
	t.Cleanup(func() { release(); img.Close() })
	return img, release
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
	img, _ := heldCache(t, t.TempDir(), 1<<20)
	openAll(t, img, 20)
}

func TestImagesWrittenDuringAWalkCountTowardTheBound(t *testing.T) {
	const maxBytes = 64 << 10
	dir := t.TempDir()
	seedOld(t, dir, 15, testImageBytes)
	img, release := heldCache(t, dir, maxBytes)
	openAll(t, img, 5)
	release()

	deadline := time.Now().Add(5 * time.Second)
	for usage(dir) > maxBytes {
		if time.Now().After(deadline) {
			t.Fatalf("the cache stays at %d bytes, over %d", usage(dir), maxBytes)
		}
		time.Sleep(10 * time.Millisecond)
	}
	for i := range 5 {
		if _, err := os.Stat(img.file("w500", fmt.Sprintf("/fresh-%d.jpg", i))); err != nil {
			t.Errorf("a new image went before the old ones: %v", err)
		}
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
