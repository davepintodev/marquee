package main

import (
	"database/sql"
	"fmt"
	"net/url"
	"path/filepath"
	"time"

	"github.com/davepintodev/marquee/internal/catalog"
)

// recordImport writes the finished download that would have brought a
// movie's file into the library, so a preview, which never downloads,
// shows a file that came from a release. The movie must already have its
// file, adopted from the library.
func recordImport(dataDir, moviesDir, titleID, release, resolution, quality string) error {
	dsn := (&url.URL{Scheme: "file", Path: filepath.Join(dataDir, catalog.FileName), RawQuery: url.Values{"_pragma": {"busy_timeout(5000)"}}.Encode()}).String()
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return err
	}
	defer func() { _ = db.Close() }()
	now := time.Now().Add(-26 * time.Hour)
	stamp := now.UTC().Format(time.RFC3339Nano)
	res, err := db.Exec(`INSERT INTO downloads (id, title_id, state, info_hash, file_name, size, release_name, resolution, quality, url,
		bytes_done, bytes_total, library_path, created_at, updated_at, at_ms)
		SELECT 'preview-import-' || id, id, 'done', '', ?2 || '.mkv', file_size, ?2, ?3, ?4, '',
		file_size, file_size, ?5 || '/' || file_path, ?6, ?6, ?7
		FROM titles WHERE id = ?1 AND have_file = 1 AND file_path != ''`,
		titleID, release, resolution, quality, moviesDir, stamp, now.UnixMilli())
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n != 1 {
		return fmt.Errorf("%s has no file in the library to record an import for", titleID)
	}
	return nil
}
