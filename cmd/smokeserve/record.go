package main

import (
	"database/sql"
	"fmt"
	"net/url"
	"path/filepath"
	"time"

	"github.com/davepintodev/marquee/internal/catalog"
)

// recordImport writes the finished download that would have brought a movie's
// or an episode's file into the library, so a preview, which never downloads,
// shows a file that came from a release. The file must already be there,
// adopted from the library.
func recordImport(dataDir, libraryDir string, in imported) error {
	dsn := (&url.URL{Scheme: "file", Path: filepath.Join(dataDir, catalog.FileName), RawQuery: url.Values{"_pragma": {"busy_timeout(5000)"}}.Encode()}).String()
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return err
	}
	defer func() { _ = db.Close() }()
	var season, number int
	from := "titles WHERE id = ?1"
	if in.episode != "" {
		if _, err := fmt.Sscanf(in.episode, "s%02de%02d", &season, &number); err != nil {
			return fmt.Errorf("%q is not an episode such as s01e02", in.episode)
		}
		from = "episodes WHERE title_id = ?1 AND season = ?8 AND number = ?9"
	}
	now := time.Now().Add(-26 * time.Hour)
	stamp := now.UTC().Format(time.RFC3339Nano)
	res, err := db.Exec(`INSERT INTO downloads (id, title_id, season, number, state, info_hash, file_name, size, release_name, resolution, quality, url,
		bytes_done, bytes_total, library_path, created_at, updated_at, at_ms, picked)
		SELECT 'preview-import-' || ?1 || ?10, ?1, ?8, ?9, 'done', '', ?2 || '.mkv', file_size, ?2, ?3, ?4, '',
		file_size, file_size, ?5 || '/' || file_path, ?6, ?6, ?7, ?11
		FROM `+from+` AND have_file = 1 AND file_path != ''`,
		in.titleID, in.release, in.resolution, in.quality, libraryDir, stamp, now.UnixMilli(), season, number, in.episode, in.pick)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n != 1 {
		return fmt.Errorf("%s %s has no file in the library to record an import for", in.titleID, in.episode)
	}
	return nil
}

type imported struct {
	titleID, episode, release, resolution, quality string
	pick                                           bool
}
