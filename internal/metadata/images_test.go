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

func TestOpenNeverWaitsForEvictionAndEvictionTrimsToTheBound(t *testing.T) {
	const (
		old      = 2000
		oldSize  = 1 << 10
		maxBytes = 1 << 20
		fresh    = 20
	)
	dir := t.TempDir()
	seed := filepath.Join(dir, "w500")
	if err := os.MkdirAll(seed, 0o750); err != nil {
		t.Fatal(err)
	}
	long := time.Now().Add(-time.Hour)
	for i := range old {
		p := filepath.Join(seed, fmt.Sprintf("old-%04d.jpg", i))
		if err := os.WriteFile(p, bytes.Repeat([]byte{1}, oldSize), 0o600); err != nil {
			t.Fatal(err)
		}
		_ = os.Chtimes(p, long, long)
	}

	release := make(chan struct{})
	var once sync.Once
	fetch := func(_ context.Context, size, filePath string) (io.ReadCloser, error) {
		return io.NopCloser(bytes.NewReader(bytes.Repeat([]byte{2}, 4<<10))), nil
	}
	img := newImages(dir, maxBytes, fetch, func() { <-release })
	t.Cleanup(func() { once.Do(func() { close(release) }); img.Close() })

	opened := make(chan error, fresh)
	for i := range fresh {
		go func() {
			f, err := img.Open(context.Background(), "w500", fmt.Sprintf("/fresh-%d.jpg", i))
			if err == nil {
				_ = f.Close()
			}
			opened <- err
		}()
	}
	for range fresh {
		select {
		case err := <-opened:
			if err != nil {
				t.Fatal(err)
			}
		case <-time.After(5 * time.Second):
			t.Fatal("Open waited for the cache to be walked")
		}
	}

	once.Do(func() { close(release) })
	deadline := time.Now().Add(10 * time.Second)
	for {
		var total int64
		_ = filepath.WalkDir(dir, func(_ string, d fs.DirEntry, err error) error {
			if err == nil && !d.IsDir() {
				if info, err := d.Info(); err == nil {
					total += info.Size()
				}
			}
			return nil
		})
		if total <= maxBytes {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("cache holds %d bytes, over %d", total, maxBytes)
		}
		time.Sleep(10 * time.Millisecond)
	}
	for i := range fresh {
		if _, err := os.Stat(img.file("w500", fmt.Sprintf("/fresh-%d.jpg", i))); err != nil {
			t.Errorf("a new image was evicted before the old ones: %v", err)
		}
	}
}

func TestForgetDropsEverySizeOfAnImage(t *testing.T) {
	fetch := func(_ context.Context, _, _ string) (io.ReadCloser, error) {
		return io.NopCloser(bytes.NewReader([]byte("img"))), nil
	}
	img := newImages(t.TempDir(), 1<<20, fetch, nil)
	t.Cleanup(img.Close)
	for _, size := range []string{"w185", "w500"} {
		f, err := img.Open(context.Background(), size, "/a.jpg")
		if err != nil {
			t.Fatal(err)
		}
		_ = f.Close()
	}
	img.Forget("/a.jpg", "w185", "w500")
	for _, size := range []string{"w185", "w500"} {
		if _, err := os.Stat(img.file(size, "/a.jpg")); !os.IsNotExist(err) {
			t.Errorf("%s still cached", size)
		}
	}
}
