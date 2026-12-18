package catalog

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"slices"
	"time"

	"github.com/davepintodev/marquee/internal/chooser"
	"github.com/davepintodev/marquee/internal/config"
)

// States of a download. A download moves queued, downloading, verifying,
// importing, done, or ends failed with a reason. One TorBox has to fetch
// first spends its time between queued and downloading caching. Paused is
// not a stored state but the API's name for a download whose Paused flag
// is set, which keeps its stored state for when it resumes.
const (
	StateQueued      = "queued"
	StateCaching     = "caching"
	StateDownloading = "downloading"
	StateVerifying   = "verifying"
	StateImporting   = "importing"
	StateDone        = "done"
	StateFailed      = "failed"
	StatePaused      = "paused"
)

// ReasonCancelled ends a download the owner cancelled; it is no failure.
const ReasonCancelled = "cancelled"

// ErrFinished means the download is done or failed already.
var ErrFinished = errors.New("catalog: the download has finished")

// ErrSettling means the download is being verified or added to the library, which can
// no longer be paused or cancelled.
var ErrSettling = errors.New("catalog: the download is being verified or added to the library")

// ErrPaused means the download was paused, so it may not move on.
var ErrPaused = errors.New("catalog: the download is paused")

// StallAfter is how long a download's bytes may stand still before the
// queue and the badges show it as stalled; the downloader itself fails it
// after a minute.
const StallAfter = 15 * time.Second

// Percent is how much of the file has arrived, or of the torrent TorBox has
// cached; 0 until the size is known.
func (d Download) Percent() int {
	if d.State == StateCaching || (d.State == StateQueued && d.Uncached) {
		return min(d.CachePercent, 100)
	}
	if d.BytesTotal <= 0 {
		return 0
	}
	return int(min(d.BytesDone*100/d.BytesTotal, 100))
}

// Stalled reports a download whose bytes stopped moving; one still queued
// or past downloading is not waiting on bytes.
func (d Download) Stalled(now time.Time, pausedAll bool) bool {
	return d.State == StateDownloading && !d.Held(pausedAll) && now.Sub(d.UpdatedAt) > StallAfter
}

// Held reports a download whose transfer is stopped: paused on its own, or
// caught by Pause all while caching or downloading. A queued download is
// not held by Pause all (it simply is not started), and one being verified
// or imported finishes, as it spends no bandwidth.
func (d Download) Held(pausedAll bool) bool {
	return d.Paused || (pausedAll && (d.State == StateCaching || d.State == StateDownloading))
}

// APIState is the state the API shows: paused, or the stored state.
func (d Download) APIState(pausedAll bool) string {
	if d.Held(pausedAll) {
		return StatePaused
	}
	return d.State
}

// ErrActiveDownload means the title or episode already has a download
// that has not finished.
var ErrActiveDownload = errors.New("catalog: the title or episode already has an active download")

// ReleaseID is a release's identity for the blocklist: the same release is
// the same whatever link it is reached by, and links may be ephemeral.
type ReleaseID struct {
	InfoHash string
	FileName string
	Size     int64
}

type NewDownload struct {
	ID          string
	TitleID     string
	Season      int // zero for a movie
	Number      int // zero for a movie
	Release     ReleaseID
	ReleaseName string
	Resolution  string // AIOStreams' parsed resolution, for the quality tag
	Quality     string // AIOStreams' parsed quality, for the quality tag
	URL         config.Secret
	// ReplaceExisting marks a download that swaps in for the file the movie
	// or episode already has: the old file stays until the new one is
	// verified and placed.
	ReplaceExisting bool
	// Picked marks a release marquee chose itself rather than one the owner
	// took from further down the list.
	Picked bool
	// Covered are the episode numbers of Season that the one file holds, as
	// a release named S01E01E02 does. A file of a single episode leaves it
	// empty; otherwise it is sorted and holds Number.
	Covered []int
	// Uncached marks a release the debrid service does not hold, which TorBox
	// must fetch before the file can be downloaded; it has no playback link.
	Uncached bool
	// PackTorrentID and PackFileID name the TorBox torrent of a season pack
	// and the file of it the download takes, when the scheduler resolved the
	// pack before queueing; zero otherwise.
	PackTorrentID, PackFileID int
}

type Download struct {
	NewDownload
	// CachePercent is how much of the torrent TorBox has fetched so far.
	CachePercent int
	// TorBoxTorrentID and TorBoxFileID name the torrent TorBox created for
	// the download, and the file of it that was chosen, once they are known.
	TorBoxTorrentID, TorBoxFileID int
	// CachingStartedAt is when the torrent was first recorded, which is when
	// caching began; zero until then.
	CachingStartedAt time.Time
	// Paused holds the download where it is until it is resumed.
	Paused      bool
	State       string
	BytesDone   int64
	BytesTotal  int64
	Reason      string
	Message     string
	LibraryPath string
	CreatedAt   time.Time
	UpdatedAt   time.Time
	TitleName   string
}

const downloadColumns = `d.id, d.title_id, t.title, d.season, d.number, d.state, d.info_hash, d.file_name, d.size,
	d.release_name, d.resolution, d.quality, d.url, d.bytes_done, d.bytes_total, d.reason, d.message,
	d.library_path, d.created_at, d.updated_at, d.replace_existing, d.covered_episodes,
	d.cached, d.cache_percent, d.torbox_torrent_id, d.torbox_file_id, d.caching_started_at, d.paused, d.picked`

func scanDownload(sc interface{ Scan(...any) error }, extra ...any) (Download, error) {
	var d Download
	var url, created, updated, covered, cachingStarted string
	var replace, cached, paused, picked int
	dest := append([]any{&d.ID, &d.TitleID, &d.TitleName, &d.Season, &d.Number, &d.State, &d.Release.InfoHash,
		&d.Release.FileName, &d.Release.Size, &d.ReleaseName, &d.Resolution, &d.Quality, &url, &d.BytesDone,
		&d.BytesTotal, &d.Reason, &d.Message, &d.LibraryPath, &created, &updated, &replace, &covered,
		&cached, &d.CachePercent, &d.TorBoxTorrentID, &d.TorBoxFileID, &cachingStarted, &paused, &picked}, extra...)
	if err := sc.Scan(dest...); err != nil {
		return Download{}, err
	}
	d.URL, d.ReplaceExisting, d.Uncached, d.Paused = config.Secret(url), replace == 1, cached == 0, paused == 1
	d.Picked = picked == 1
	d.Covered = decodeCovered(covered)
	d.CreatedAt, _ = time.Parse(time.RFC3339Nano, created)
	d.UpdatedAt, _ = time.Parse(time.RFC3339Nano, updated)
	d.CachingStartedAt, _ = time.Parse(time.RFC3339Nano, cachingStarted)
	return d, nil
}

func (s *Store) stamp() string { return s.now().UTC().Format(time.RFC3339Nano) }

// AddDownload queues a download. A title or episode with an unfinished
// download, or one that an unfinished download's file already covers,
// answers ErrActiveDownload, a title that is not in the library
// ErrNotFound.
func (s *Store) AddDownload(ctx context.Context, n NewDownload) (Download, error) {
	tx, err := s.w.BeginTx(ctx, nil)
	if err != nil {
		return Download{}, err
	}
	defer func() { _ = tx.Rollback() }()
	var exists int
	if err := tx.QueryRowContext(ctx, `SELECT 1 FROM titles WHERE id = ?`, n.TitleID).Scan(&exists); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return Download{}, ErrNotFound
		}
		return Download{}, err
	}
	covered := normalizeCovered(n.Number, n.Covered)
	if n.Season != 0 || n.Number != 0 {
		busy, err := coveredBusy(ctx, tx, n.TitleID, n.Season, append([]int{n.Number}, covered...), n.ID)
		if err != nil {
			return Download{}, err
		}
		if busy {
			return Download{}, ErrActiveDownload
		}
	}
	stored := ""
	if len(covered) > 1 {
		b, _ := json.Marshal(covered)
		stored = string(b)
	}
	now := s.stamp()
	_, err = tx.ExecContext(ctx, `INSERT INTO downloads (id, title_id, season, number, state, info_hash, file_name, size,
		release_name, resolution, quality, url, replace_existing, covered_episodes, cached, torbox_torrent_id, torbox_file_id, created_at, updated_at, picked)
		VALUES (?, ?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		n.ID, n.TitleID, n.Season, n.Number, n.Release.InfoHash, n.Release.FileName, n.Release.Size,
		n.ReleaseName, n.Resolution, n.Quality, n.URL.Reveal(), b2i(n.ReplaceExisting), stored, b2i(!n.Uncached),
		n.PackTorrentID, n.PackFileID, now, now, b2i(n.Picked))
	if err != nil {
		if isUnique(err) {
			return Download{}, ErrActiveDownload
		}
		return Download{}, err
	}
	if err := tx.Commit(); err != nil {
		return Download{}, err
	}
	return s.GetDownload(ctx, n.ID)
}

// SetDownloadFile records which file of its release an unfinished download
// takes once that is known, as for the first episode of a season pack whose
// file list TorBox only shows after caching it. It answers
// ErrActiveDownload when another download already holds an episode the file
// covers, and ErrNotFound when the download is gone or finished.
func (s *Store) SetDownloadFile(ctx context.Context, id string, release ReleaseID, covered []int, fileID int) (Download, error) {
	tx, err := s.w.BeginTx(ctx, nil)
	if err != nil {
		return Download{}, err
	}
	defer func() { _ = tx.Rollback() }()
	var titleID string
	var season, number int
	err = tx.QueryRowContext(ctx, `SELECT title_id, season, number FROM downloads WHERE id = ? AND state NOT IN ('done', 'failed')`, id).
		Scan(&titleID, &season, &number)
	if errors.Is(err, sql.ErrNoRows) {
		return Download{}, ErrNotFound
	}
	if err != nil {
		return Download{}, err
	}
	all := normalizeCovered(number, covered)
	busy, err := coveredBusy(ctx, tx, titleID, season, all, id)
	if err != nil {
		return Download{}, err
	}
	if busy {
		return Download{}, ErrActiveDownload
	}
	stored := ""
	if len(all) > 1 {
		b, _ := json.Marshal(all)
		stored = string(b)
	}
	_, err = tx.ExecContext(ctx, `UPDATE downloads SET file_name = ?, size = ?, covered_episodes = ?, torbox_file_id = ?, updated_at = ? WHERE id = ?`,
		release.FileName, release.Size, stored, fileID, s.stamp(), id)
	if err != nil {
		return Download{}, err
	}
	if err := tx.Commit(); err != nil {
		return Download{}, err
	}
	return s.GetDownload(ctx, id)
}

// normalizeCovered is the episodes a file holds, sorted and without
// repeats, with the target among them; a single episode is none at all.
func normalizeCovered(target int, covered []int) []int {
	all := slices.Clone(covered)
	if len(all) > 0 {
		all = append(all, target)
	}
	slices.Sort(all)
	return slices.Compact(all)
}

func decodeCovered(stored string) []int {
	if stored == "" {
		return nil
	}
	var out []int
	_ = json.Unmarshal([]byte(stored), &out)
	return out
}

// coveredBusy reports whether an unfinished download of the season other
// than exceptID already targets or covers any of the episodes, so that two
// files never claim the same one.
func coveredBusy(ctx context.Context, tx dbtx, titleID string, season int, numbers []int, exceptID string) (bool, error) {
	rows, err := tx.QueryContext(ctx, `SELECT number, covered_episodes FROM downloads
		WHERE title_id = ? AND season = ? AND id != ? AND state NOT IN ('done', 'failed')`, titleID, season, exceptID)
	if err != nil {
		return false, err
	}
	defer func() { _ = rows.Close() }()
	for rows.Next() {
		var number int
		var stored string
		if err := rows.Scan(&number, &stored); err != nil {
			return false, err
		}
		for _, c := range append(decodeCovered(stored), number) {
			if slices.Contains(numbers, c) {
				return true, nil
			}
		}
	}
	return false, rows.Err()
}

// ActiveDownloadFor returns the unfinished download of a title or episode,
// the one that targets it or whose file covers it.
func (s *Store) ActiveDownloadFor(ctx context.Context, titleID string, season, number int) (Download, error) {
	ds, err := s.queryDownloads(ctx, `WHERE d.title_id = ? AND d.season = ? AND d.state NOT IN ('done', 'failed')
		ORDER BY d.number = ? DESC, d.created_at, d.rowid`, titleID, season, number)
	if err != nil {
		return Download{}, err
	}
	for _, d := range ds {
		if d.Number == number || slices.Contains(d.Covered, number) {
			return d, nil
		}
	}
	return Download{}, sql.ErrNoRows
}

func (s *Store) GetDownload(ctx context.Context, id string) (Download, error) {
	d, err := scanDownload(s.r.QueryRowContext(ctx, `SELECT `+downloadColumns+` FROM downloads d JOIN titles t ON t.id = d.title_id WHERE d.id = ?`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return Download{}, ErrNotFound
	}
	return d, err
}

const queryDownloadsPrefix = `SELECT ` + downloadColumns + ` FROM downloads d JOIN titles t ON t.id = d.title_id `

func (s *Store) queryDownloads(ctx context.Context, where string, args ...any) ([]Download, error) {
	rows, err := s.r.QueryContext(ctx, queryDownloadsPrefix+where, args...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := []Download{}
	for rows.Next() {
		d, err := scanDownload(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, d)
	}
	return out, rows.Err()
}

// ActiveDownloads are the downloads that have not finished, oldest first.
func (s *Store) ActiveDownloads(ctx context.Context) ([]Download, error) {
	return s.queryDownloads(ctx, `WHERE d.state NOT IN ('done', 'failed') ORDER BY d.created_at, d.rowid`)
}

const (
	finishedDownloadsByTitleWhere = `WHERE d.state IN ('done', 'failed') AND d.title_id = ? ORDER BY d.at_ms DESC, d.rowid DESC`
	finishedDownloadsByTitleSQL   = queryDownloadsPrefix + finishedDownloadsByTitleWhere
)

// FinishedDownloads are the done and failed downloads, newest first; a
// non-empty titleID narrows them to one title.
func (s *Store) FinishedDownloads(ctx context.Context, titleID string) ([]Download, error) {
	if titleID != "" {
		return s.queryDownloads(ctx, finishedDownloadsByTitleWhere, titleID)
	}
	return s.queryDownloads(ctx, `WHERE d.state IN ('done', 'failed') ORDER BY d.at_ms DESC, d.rowid DESC`)
}

// DownloadsKeep is how many of the newest finished downloads are kept.
const DownloadsKeep = 5000

// pruneDownloads drops the finished downloads older than the newest
// downloadsKeep, except the latest of each movie and episode: the
// scheduler reads how a target last ended and a retry needs the failure.
// Running downloads are never touched, and the blocklist and the files
// the library has live elsewhere.
func (s *Store) pruneDownloads(ctx context.Context, tx dbtx) error {
	_, err := tx.ExecContext(ctx, `DELETE FROM downloads
		WHERE state IN ('done', 'failed')
		AND (at_ms, rowid) < (SELECT at_ms, rowid FROM downloads WHERE state IN ('done', 'failed')
			ORDER BY at_ms DESC, rowid DESC LIMIT 1 OFFSET ?)
		AND rowid != (SELECT l.rowid FROM downloads l
			WHERE l.title_id = downloads.title_id AND l.season = downloads.season AND l.number = downloads.number
			AND l.state IN ('done', 'failed') ORDER BY l.at_ms DESC, l.rowid DESC LIMIT 1)`, s.downloadsKeep-1)
	return err
}

// SetDownloadState moves an unfinished download to state. A download that
// is gone (its title was removed) or already finished answers ErrNotFound,
// one that was paused ErrPaused.
func (s *Store) SetDownloadState(ctx context.Context, id, state string) error {
	res, err := s.w.ExecContext(ctx, `UPDATE downloads SET state = ?, updated_at = ? WHERE id = ? AND state NOT IN ('done', 'failed') AND paused = 0`, state, s.stamp(), id)
	if err := affected(res, err); !errors.Is(err, ErrNotFound) {
		return err
	}
	var paused int
	err = s.w.QueryRowContext(ctx, `SELECT paused FROM downloads WHERE id = ? AND state NOT IN ('done', 'failed')`, id).Scan(&paused)
	switch {
	case errors.Is(err, sql.ErrNoRows):
		return ErrNotFound
	case err != nil:
		return err
	case paused == 1:
		return ErrPaused
	}
	return ErrNotFound
}

func settledErr(state string) error {
	switch state {
	case StateDone, StateFailed:
		return ErrFinished
	case StateVerifying, StateImporting:
		return ErrSettling
	}
	return nil
}

// stoppable is the SQL test for a download that can still be paused or
// cancelled: it has not got all its bytes yet.
const stoppable = `state IN ('queued', 'caching', 'downloading')`

// PauseDownload holds a download where it is until ResumeDownload. One
// TorBox is caching goes back to queued, so it waits for a free TorBox
// place when it resumes; its torrent stays recorded and is watched again.
// It answers ErrNotFound for no such download, ErrFinished or ErrSettling
// for one that can no longer be paused.
func (s *Store) PauseDownload(ctx context.Context, id string) (Download, error) {
	res, err := s.w.ExecContext(ctx, `UPDATE downloads SET paused = 1,
		state = CASE WHEN state = 'caching' THEN 'queued' ELSE state END
		WHERE id = ? AND `+stoppable, id)
	if err := affected(res, err); err != nil {
		return Download{}, s.whyNot(ctx, id, err)
	}
	return s.GetDownload(ctx, id)
}

// ResumeDownload lets a paused download run again from where it stopped.
// A download that is not paused is left as it is.
func (s *Store) ResumeDownload(ctx context.Context, id string) (Download, error) {
	res, err := s.w.ExecContext(ctx, `UPDATE downloads SET paused = 0,
		updated_at = CASE WHEN paused = 1 THEN ? ELSE updated_at END
		WHERE id = ? AND state NOT IN ('done', 'failed')`, s.stamp(), id)
	if err := affected(res, err); err != nil {
		return Download{}, s.whyNot(ctx, id, err)
	}
	return s.GetDownload(ctx, id)
}

// PausedAll reports whether Pause all is on.
func (s *Store) PausedAll(ctx context.Context) (bool, error) {
	return pausedAll(ctx, s.r)
}

func pausedAll(ctx context.Context, q queryer) (bool, error) {
	rows, err := q.QueryContext(ctx, `SELECT paused FROM pause_all WHERE id = 1`)
	if err != nil {
		return false, err
	}
	defer func() { _ = rows.Close() }()
	var on int
	if rows.Next() {
		if err := rows.Scan(&on); err != nil {
			return false, err
		}
	}
	return on == 1, rows.Err()
}

// SetPausedAll switches Pause all on or off and reports whether that
// changed it. Each download's own paused flag is left alone, so switching
// off gives back exactly what was paused one by one. Switching off also
// restarts the stall clock of the downloads it releases, since their bytes
// stood still while held.
func (s *Store) SetPausedAll(ctx context.Context, on bool) (changed bool, err error) {
	tx, err := s.w.BeginTx(ctx, nil)
	if err != nil {
		return false, err
	}
	defer func() { _ = tx.Rollback() }()
	was, err := pausedAll(ctx, tx)
	if err != nil {
		return false, err
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO pause_all (id, paused) VALUES (1, ?1)
		ON CONFLICT (id) DO UPDATE SET paused = excluded.paused`, b2i(on)); err != nil {
		return false, err
	}
	if was && !on {
		if _, err := tx.ExecContext(ctx, `UPDATE downloads SET updated_at = ? WHERE paused = 0 AND state IN ('caching', 'downloading')`, s.stamp()); err != nil {
			return false, err
		}
	}
	return was != on, tx.Commit()
}

func (s *Store) whyNot(ctx context.Context, id string, err error) error {
	if !errors.Is(err, ErrNotFound) {
		return err
	}
	var state string
	if err := s.w.QueryRowContext(ctx, `SELECT state FROM downloads WHERE id = ?`, id).Scan(&state); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		return err
	}
	if e := settledErr(state); e != nil {
		return e
	}
	return ErrNotFound
}

// CancelDownload ends a download the owner gave up on: its release is
// blocklisted, and the movie or the episodes its file covers are searched
// again at once, so another release is found. It answers ErrNotFound for no
// such download, ErrFinished or ErrSettling for one that can no longer be
// cancelled.
func (s *Store) CancelDownload(ctx context.Context, id, message string) (Download, error) {
	tx, err := s.w.BeginTx(ctx, nil)
	if err != nil {
		return Download{}, err
	}
	defer func() { _ = tx.Rollback() }()
	d, err := scanDownload(tx.QueryRowContext(ctx, `SELECT `+downloadColumns+` FROM downloads d JOIN titles t ON t.id = d.title_id WHERE d.id = ?`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return Download{}, ErrNotFound
	}
	if err != nil {
		return Download{}, err
	}
	if e := settledErr(d.State); e != nil {
		return Download{}, e
	}
	if err := s.endTx(ctx, tx, d.ID, d.Release, ReasonCancelled, message, true); err != nil {
		return Download{}, err
	}
	numbers := []int{d.Number}
	if len(d.Covered) > 0 {
		numbers = d.Covered
	}
	for _, n := range numbers {
		if _, err := tx.ExecContext(ctx, `INSERT INTO schedule (title_id, season, number, attempts, follow_up) VALUES (?, ?, ?, 0, 1)
			ON CONFLICT (title_id, season, number) DO UPDATE SET follow_up = 1, next_at = NULL`, d.TitleID, d.Season, n); err != nil {
			return Download{}, err
		}
	}
	if err := tx.Commit(); err != nil {
		return Download{}, err
	}
	return d, nil
}

// SetDownloadCaching records how far TorBox has fetched a download's torrent,
// and which torrent and file that is. A download already transferring or
// further on keeps its state and torrent, so a late report never moves it
// back. A paused one keeps its state but records the torrent, so a cancel
// can delete it and a resume reuses it. A download that is gone or finished
// answers ErrNotFound.
func (s *Store) SetDownloadCaching(ctx context.Context, id string, percent, torrentID, fileID int) error {
	res, err := s.w.ExecContext(ctx, `UPDATE downloads SET
        torbox_torrent_id = ?1,
        torbox_file_id = ?2,
        caching_started_at = CASE WHEN paused = 0 AND caching_started_at = '' THEN ?3 ELSE caching_started_at END,
        cache_percent = CASE WHEN paused = 0 THEN ?4 ELSE cache_percent END,
        updated_at = CASE WHEN paused = 0 THEN ?3 ELSE updated_at END,
        state = CASE WHEN paused = 0 THEN 'caching' ELSE state END
        WHERE id = ?5 AND state IN ('queued', 'caching') AND (
            torbox_torrent_id != ?1 OR torbox_file_id != ?2 OR
            (paused = 0 AND (state = 'queued' OR caching_started_at = '' OR cache_percent != ?4))
        )`, torrentID, fileID, s.stamp(), percent, id)
	if err := affected(res, err); !errors.Is(err, ErrNotFound) {
		return err
	}
	var exists int
	err = s.r.QueryRowContext(ctx, `SELECT 1 FROM downloads WHERE id = ? AND state NOT IN ('done', 'failed')`, id).Scan(&exists)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrNotFound
	}
	return err
}

// UncachedActive counts the downloads waiting for TorBox or being fetched by
// it, which is what the number of torrents TorBox may cache at once limits.
// A paused one holds no place.
func (s *Store) UncachedActive(ctx context.Context) (int, error) {
	var n int
	err := s.r.QueryRowContext(ctx, `SELECT COUNT(*) FROM downloads WHERE cached = 0 AND state IN ('queued', 'caching') AND paused = 0`).Scan(&n)
	return n, err
}

const torrentUsersSQL = `SELECT id FROM downloads WHERE torbox_torrent_id = ? AND torbox_torrent_id != 0 AND id != ? AND state NOT IN ('done', 'failed')`

// TorrentUsers are the unfinished downloads other than exceptID that refer
// to the TorBox torrent, which must not be deleted while any of them runs.
func (s *Store) TorrentUsers(ctx context.Context, torrentID int, exceptID string) ([]string, error) {
	if torrentID == 0 {
		return nil, nil
	}
	rows, err := s.r.QueryContext(ctx, torrentUsersSQL, torrentID, exceptID)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

// TorrentInUse reports whether an unfinished download other than exceptID
// refers to the TorBox torrent, in which case it must not be deleted.
func (s *Store) TorrentInUse(ctx context.Context, torrentID int, exceptID string) (bool, error) {
	ids, err := s.TorrentUsers(ctx, torrentID, exceptID)
	return len(ids) > 0, err
}

// SetDownloadProgress records the bytes written and the size the server
// reported. It does not announce itself: the transfer manager reports live
// bytes to listeners, and this only keeps them across a restart.
func (s *Store) SetDownloadProgress(ctx context.Context, id string, done, total int64) error {
	// updated_at moves only with the bytes, so a download whose bytes stop
	// moving shows as stalled.
	res, err := s.w.DB.ExecContext(ctx, `UPDATE downloads SET updated_at = CASE WHEN bytes_done != ? THEN ? ELSE updated_at END,
		bytes_done = ?, bytes_total = ? WHERE id = ? AND state NOT IN ('done', 'failed')`, done, s.stamp(), done, total, id)
	return affected(res, err)
}

// SetDownloadLibraryPath remembers where an import is moving the file, so a
// restart in the middle can tell whether the move happened.
func (s *Store) SetDownloadLibraryPath(ctx context.Context, id, path string) error {
	res, err := s.w.ExecContext(ctx, `UPDATE downloads SET library_path = ?, updated_at = ? WHERE id = ? AND state NOT IN ('done', 'failed')`, path, s.stamp(), id)
	return affected(res, err)
}

// File describes a video in the library: Path is relative to the movies or
// series folder, Fingerprint is importer.Fingerprint's. A zero File means
// nothing is known about it.
type File struct {
	Path        string
	Size        int64
	Fingerprint string
}

// FinishDownload marks an imported download done and the title or episode
// as having its file, together, records the file, and drops the playback
// link.
func (s *Store) FinishDownload(ctx context.Context, id string, f File) error {
	tx, err := s.w.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	var titleID, stored string
	var season, number int
	if err := tx.QueryRowContext(ctx, `SELECT title_id, season, number, covered_episodes FROM downloads WHERE id = ? AND state NOT IN ('done', 'failed')`, id).
		Scan(&titleID, &season, &number, &stored); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		return err
	}
	numbers := []int{number}
	if c := decodeCovered(stored); len(c) > 0 {
		numbers = c
	}
	now := s.now()
	if _, err := tx.ExecContext(ctx, `UPDATE downloads SET state = 'done', url = '', bytes_done = bytes_total, updated_at = ?, at_ms = ? WHERE id = ?`,
		now.UTC().Format(time.RFC3339Nano), now.UnixMilli(), id); err != nil {
		return err
	}
	for _, n := range numbers {
		var err error
		if season == 0 && number == 0 {
			_, err = tx.ExecContext(ctx, `UPDATE titles SET have_file = 1, file_path = ?, file_size = ?, file_fingerprint = ? WHERE id = ?`,
				f.Path, f.Size, f.Fingerprint, titleID)
		} else {
			_, err = tx.ExecContext(ctx, `UPDATE episodes SET have_file = 1, file_path = ?, file_size = ?, file_fingerprint = ?
				WHERE title_id = ? AND season = ? AND number = ?`, f.Path, f.Size, f.Fingerprint, titleID, season, n)
		}
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM schedule WHERE title_id = ? AND season = ? AND number = ?`, titleID, season, n); err != nil {
			return err
		}
	}
	if err := s.pruneDownloads(ctx, tx); err != nil {
		return err
	}
	return tx.Commit()
}

// DuplicateEpisode finds an episode of the series, outside the given ones,
// that has a file with this fingerprint. numbers are the episodes of season
// the file being checked will hold, so the bytes a multi-episode file shares
// between its own episodes are no duplicate. It reports false when none has.
func (s *Store) DuplicateEpisode(ctx context.Context, titleID, fingerprint string, season int, numbers []int) (int, int, bool, error) {
	if fingerprint == "" {
		return 0, 0, false, nil
	}
	own, _ := json.Marshal(numbers)
	var sn, nr int
	err := s.r.QueryRowContext(ctx, `SELECT season, number FROM episodes
		WHERE title_id = ? AND file_fingerprint = ? AND have_file = 1
		AND NOT (season = ? AND number IN (SELECT value FROM json_each(?)))
		ORDER BY season, number LIMIT 1`, titleID, fingerprint, season, string(own)).Scan(&sn, &nr)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, 0, false, nil
	}
	return sn, nr, err == nil, err
}

// FailDownload ends a download with a reason and a plain-language message
// and drops the playback link. With blocklist set the release is also
// blocklisted, so it is not tried again.
func (s *Store) FailDownload(ctx context.Context, id, reason, message string, blocklist bool) error {
	tx, err := s.w.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	var r ReleaseID
	if err := tx.QueryRowContext(ctx, `SELECT info_hash, file_name, size FROM downloads WHERE id = ? AND state NOT IN ('done', 'failed')`, id).
		Scan(&r.InfoHash, &r.FileName, &r.Size); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		return err
	}
	if err := s.endTx(ctx, tx, id, r, reason, message, blocklist); err != nil {
		return err
	}
	return tx.Commit()
}

func (s *Store) endTx(ctx context.Context, tx dbtx, id string, r ReleaseID, reason, message string, blocklist bool) error {
	now := s.now()
	if _, err := tx.ExecContext(ctx, `UPDATE downloads SET state = 'failed', url = '', reason = ?, message = ?, updated_at = ?, at_ms = ? WHERE id = ?`,
		reason, message, now.UTC().Format(time.RFC3339Nano), now.UnixMilli(), id); err != nil {
		return err
	}
	if blocklist {
		if _, err := tx.ExecContext(ctx, `INSERT INTO blocklist (identity, blocked_at, reason) VALUES (?, ?, ?)
			ON CONFLICT (identity) DO UPDATE SET blocked_at = excluded.blocked_at, reason = excluded.reason`,
			chooser.IdentityOf(r.InfoHash, r.FileName, r.Size), now.UTC().Format(time.RFC3339), reason); err != nil {
			return err
		}
	}
	return s.pruneDownloads(ctx, tx)
}

// ComponentStatus is the last known outcome of calling an outside service.
type ComponentStatus struct {
	OK      bool
	Message string
	At      time.Time
}

// SetComponentStatus records the outcome of the latest call to component,
// for the Health page.
func (s *Store) SetComponentStatus(ctx context.Context, component string, ok bool, message string) error {
	_, err := s.w.ExecContext(ctx, `INSERT INTO component_status (component, ok, message, at) VALUES (?, ?, ?, ?)
		ON CONFLICT DO UPDATE SET ok = excluded.ok, message = excluded.message, at = excluded.at`, component, b2i(ok), message, s.stamp())
	return err
}

// GetComponentStatus returns the recorded outcome, and false when there is none.
func (s *Store) GetComponentStatus(ctx context.Context, component string) (ComponentStatus, bool, error) {
	var st ComponentStatus
	var ok int
	var at string
	err := s.r.QueryRowContext(ctx, `SELECT ok, message, at FROM component_status WHERE component = ?`, component).Scan(&ok, &st.Message, &at)
	if errors.Is(err, sql.ErrNoRows) {
		return ComponentStatus{}, false, nil
	}
	if err != nil {
		return ComponentStatus{}, false, err
	}
	st.OK = ok == 1
	st.At, _ = time.Parse(time.RFC3339Nano, at)
	return st, true, nil
}

func affected(res sql.Result, err error) error {
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// isUnique recognises SQLite's UNIQUE and PRIMARY KEY constraint errors
// (extended result codes 2067 and 1555) without importing the driver here.
func isUnique(err error) bool {
	var c interface{ Code() int }
	return errors.As(err, &c) && (c.Code() == 2067 || c.Code() == 1555)
}
