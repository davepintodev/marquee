package metadata

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"slices"
	"sort"
	"strings"
	"sync"
	"sync/atomic"

	"github.com/davepintodev/marquee/internal/keylock"
)

const (
	// A poster or backdrop is a few hundred kilobytes; a larger body is not one.
	maxImageBytes = 20 << 20
	// DefaultCacheBytes bounds the image cache; the oldest files go first.
	DefaultCacheBytes = 256 << 20
)

// ErrLocal marks a failure on marquee's side of the image cache, such as a
// full or unwritable disk, as opposed to TMDB failing to answer.
var ErrLocal = errors.New("image cache")

// Images keeps TMDB images on disk, keyed by TMDB's file path and the size
// asked for, so the browser never talks to TMDB and each file is fetched once.
// Its size is tallied in memory and trimmed in the background, so serving an
// image never waits on a walk of the whole cache.
type Images struct {
	dir       string
	maxBytes  int64
	fetch     func(ctx context.Context, size, filePath string) (io.ReadCloser, error)
	locks     keylock.Locks
	used      atomic.Int64
	kick      chan struct{}
	done      chan struct{}
	stopped   chan struct{}
	closeOnce sync.Once
	trace     func(event string)
}

// NewImages caches under dir, which is created on first use and must not be
// inside a library. Close stops its background trimming.
func NewImages(dir string, maxBytes int64, c *Client) *Images {
	return newImages(dir, maxBytes, c.FetchImage, nil)
}

func newImages(dir string, maxBytes int64, fetch func(ctx context.Context, size, filePath string) (io.ReadCloser, error), trace func(event string)) *Images {
	if maxBytes <= 0 {
		maxBytes = DefaultCacheBytes
	}
	i := &Images{dir: dir, maxBytes: maxBytes, fetch: fetch, trace: trace,
		kick: make(chan struct{}, 1), done: make(chan struct{}), stopped: make(chan struct{})}
	go i.trim()
	return i
}

func (i *Images) note(event string) {
	if i.trace != nil {
		i.trace(event)
	}
}

// Close stops the background trimming and waits for a walk under way.
func (i *Images) Close() {
	i.closeOnce.Do(func() { close(i.done) })
	<-i.stopped
}

func (i *Images) file(size, filePath string) string {
	sum := sha256.Sum256([]byte(size + "|" + filePath))
	ext := strings.ToLower(path.Ext(filePath))
	if _, ok := contentTypes[ext]; !ok {
		ext = ".jpg"
	}
	return filepath.Join(i.dir, size, hex.EncodeToString(sum[:16])+ext)
}

var contentTypes = map[string]string{".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp"}

// ContentType is the type of a cached file, from its extension.
func ContentType(file string) string { return contentTypes[strings.ToLower(filepath.Ext(file))] }

// Open returns the cached file for the image, opened for reading, fetching
// it first when the cache has none. Concurrent calls for one image share one
// fetch.
func (i *Images) Open(ctx context.Context, size, filePath string) (*os.File, error) {
	file := i.file(size, filePath)
	if f, err := os.Open(file); err == nil {
		return f, nil
	}
	unlock := i.locks.Lock(file)
	defer unlock()
	if f, err := os.Open(file); err == nil {
		return f, nil
	}
	n, err := i.download(ctx, size, filePath, file)
	if err != nil {
		return nil, err
	}
	// Opened before the trimmer hears of it, so an eviction it sets off
	// cannot take the file away before it is served.
	f, err := os.Open(file)
	if err != nil {
		return nil, fmt.Errorf("%w: %w", ErrLocal, err)
	}
	if i.used.Add(n) > i.maxBytes {
		select {
		case i.kick <- struct{}{}:
			i.note("kicked")
		default:
		}
	}
	return f, nil
}

func (i *Images) download(ctx context.Context, size, filePath, file string) (written int64, err error) {
	body, err := i.fetch(ctx, size, filePath)
	if err != nil {
		return 0, err
	}
	defer func() { _ = body.Close() }()

	// The temp file sits beside the target so the rename never crosses filesystems.
	if err := os.MkdirAll(filepath.Dir(file), 0o750); err != nil {
		return 0, fmt.Errorf("%w: %w", ErrLocal, err)
	}
	tmp, err := os.CreateTemp(filepath.Dir(file), ".partial-*")
	if err != nil {
		return 0, fmt.Errorf("%w: %w", ErrLocal, err)
	}
	defer func() {
		if err != nil {
			_ = os.Remove(tmp.Name())
		}
	}()
	src := &trackedReader{r: io.LimitReader(body, maxImageBytes+1)}
	n, copyErr := io.Copy(tmp, src)
	switch {
	case copyErr != nil && ctx.Err() != nil:
		err = ctx.Err()
	case copyErr != nil && src.err != nil:
		err = fmt.Errorf("%w: image cut short", ErrUnavailable)
	case copyErr != nil:
		err = fmt.Errorf("%w: %w", ErrLocal, copyErr)
	case n > maxImageBytes:
		err = fmt.Errorf("%w: image too large", ErrUnavailable)
	case n == 0:
		err = fmt.Errorf("%w: empty image", ErrUnavailable)
	}
	if err != nil {
		_ = tmp.Close()
		return 0, err
	}
	if err = tmp.Close(); err != nil {
		return 0, fmt.Errorf("%w: %w", ErrLocal, err)
	}
	if err = os.Rename(tmp.Name(), file); err != nil {
		return 0, fmt.Errorf("%w: %w", ErrLocal, err)
	}
	return n, nil
}

// trackedReader remembers a read error, so a failed copy can be told apart
// as the download's or the disk's.
type trackedReader struct {
	r   io.Reader
	err error
}

func (t *trackedReader) Read(p []byte) (int, error) {
	n, err := t.r.Read(p)
	if err != nil && err != io.EOF {
		t.err = err
	}
	return n, err
}

// Forget deletes the cached copies of an image in each of sizes.
func (i *Images) Forget(filePath string, sizes ...string) {
	for _, size := range sizes {
		file := i.file(size, filePath)
		unlock := i.locks.Lock(file)
		if info, err := os.Stat(file); err == nil && os.Remove(file) == nil {
			i.used.Add(-info.Size())
		}
		unlock()
	}
}

// trim tallies the cache once at start, then evicts whenever a download
// takes it over its bound.
func (i *Images) trim() {
	defer close(i.stopped)
	for {
		again := true
		for again {
			again = i.evict()
			i.note("evicted")
		}
		i.note("idle")
		select {
		case <-i.done:
			return
		case <-i.kick:
		}
	}
}

// evict removes the oldest files while the cache is over its bound. A file
// being served stays readable after its removal, and the newest go last. The
// tally restarts at zero before the walk, so what downloads add meanwhile is
// kept on top of the walk's total; a file both counted is only overcounted,
// which the next walk corrects. It reports whether those downloads took the
// cache over its bound again.
func (i *Images) evict() (again bool) {
	i.used.Store(0)
	type cached struct {
		path string
		size int64
		mod  int64
	}
	var files []cached
	var total int64
	_ = filepath.WalkDir(i.dir, func(p string, d os.DirEntry, err error) error {
		if err != nil || d.IsDir() || strings.HasPrefix(d.Name(), ".partial-") {
			return nil
		}
		info, err := d.Info()
		if err != nil {
			return nil
		}
		files = append(files, cached{p, info.Size(), info.ModTime().UnixNano()})
		total += info.Size()
		return nil
	})
	i.note("walked")
	if total > i.maxBytes {
		sort.Slice(files, func(a, b int) bool { return files[a].mod < files[b].mod })
		for _, f := range files {
			if total <= i.maxBytes {
				break
			}
			select {
			case <-i.done:
				i.used.Add(total)
				return false
			default:
			}
			if os.Remove(f.path) == nil {
				total -= f.size
			}
		}
	}
	return i.used.Add(total) > i.maxBytes && total <= i.maxBytes
}

// imageSizes are the TMDB sizes marquee serves for each kind of image, the
// default first. The backdrop default is w1280 because the title screen's
// header is full width; w780 only covers a tile.
var imageSizes = map[string][]string{
	"poster":   {"w500", "w185", "w342"},
	"backdrop": {"w1280", "w780"},
	"profile":  {"w185", "w45", "h632"},
}

// ImageSizes lists the sizes served for kind ("poster", "backdrop" or
// "profile"), the default first.
func ImageSizes(kind string) []string { return imageSizes[kind] }

// ImageSize picks the size a request's w values name for kind: kind's
// default when there are none, false when kind has no such size or more
// than one is given.
func ImageSize(kind string, w []string) (string, bool) {
	sizes := imageSizes[kind]
	switch {
	case len(sizes) == 0 || len(w) > 1:
		return "", false
	case len(w) == 0:
		return sizes[0], true
	}
	return w[0], slices.Contains(sizes, w[0])
}
