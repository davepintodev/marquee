// Package scheduler decides what marquee searches for and when: it looks
// for every monitored title or aired episode that has no file, backs off
// when a search finds nothing, hands what it finds to the download queue,
// and keeps each series' episode list fresh. State lives in the catalog, so
// a restart carries on where it stopped.
//
// In dry-run it searches and chooses but only records what it would grab:
// nothing is queued, so nothing downstream needs to know.
package scheduler

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"sync"
	"sync/atomic"
	"time"

	"github.com/davepintodev/marquee/internal/aiostreams"
	"github.com/davepintodev/marquee/internal/catalog"
	"github.com/davepintodev/marquee/internal/chooser"
	"github.com/davepintodev/marquee/internal/config"
	"github.com/davepintodev/marquee/internal/metadata"
	"github.com/davepintodev/marquee/internal/pipeline"
	"github.com/davepintodev/marquee/internal/torbox"
)

const (
	// SearchGap is the least time between two searches of AIOStreams, each
	// of which fans out to its addons and the debrid.
	SearchGap = 5 * time.Second
	// FallbackTick is the longest the loop sleeps when Tuning.Tick is unset.
	FallbackTick = 5 * time.Minute
	// minSleep keeps a due moment a pass could not clear, such as a refresh that cannot be recorded, from spinning the loop.
	minSleep = time.Second
	// RefreshRetry is how long a failed TMDB refresh waits to be tried again.
	RefreshRetry = time.Hour
	// FirstRetryDelay is how long after an empty first search the one quick retry comes.
	FirstRetryDelay = 10 * time.Second
)

// A reported miss waits the step for the number of them in a row, and the last
// step, a day, for ever after. An empty first answer is not one until its quick
// retry misses too, so the retry uses no step.
var backoff = []time.Duration{15 * time.Minute, time.Hour, 6 * time.Hour, 24 * time.Hour}

// The source failing is its own backoff, independent of any title's.
var sourceBackoff = []time.Duration{time.Minute, 5 * time.Minute, 15 * time.Minute, time.Hour}

func step(steps []time.Duration, n int) time.Duration { return steps[min(n, len(steps)-1)] }

// Source is the part of the AIOStreams client the scheduler uses.
type Source interface {
	Search(ctx context.Context, typ, id string) ([]aiostreams.Stream, error)
}

// TMDB is the part of the metadata client the scheduler uses.
type TMDB interface {
	Details(ctx context.Context, kind string, id int) (metadata.Details, error)
	Names(ctx context.Context, kind string, id int, title string) (metadata.Names, error)
}

// TorBox is the part of the TorBox client the scheduler resolves season
// packs with.
type TorBox interface {
	CreateTorrent(ctx context.Context, infoHash string) (torbox.Torrent, error)
	GetTorrent(ctx context.Context, torrentID int) (torbox.Torrent, error)
	DeleteTorrent(ctx context.Context, torrentID int) error
}

type Transfers interface {
	Enqueue(ctx context.Context, j pipeline.Job) (catalog.Download, error)
}

// Tuning holds what tests change; the zero value is production.
type Tuning struct {
	// Tick is the longest the loop sleeps without looking for work, a net
	// under the moments it computes and the changes it is told of; default
	// 5 minutes. A negative Tick runs no loop, and the caller drives the
	// scheduler with Step.
	Tick time.Duration
	// OnPass, when set, is called after each pass of the loop, so a test can
	// tell when it ran.
	OnPass func()
}

// Options are the scheduler's dependencies.
type Options struct {
	Catalog   *catalog.Store
	Source    Source
	TMDB      TMDB
	Transfers Transfers
	// DryRun makes the scheduler record "would grab" instead of queueing.
	DryRun bool
	// Profiles are the quality profiles a title is judged by; the zero value
	// has only the built-in default.
	Profiles config.ProfileSet
	// TorBoxMaxActive is how many uncached downloads TorBox may be caching
	// at once. Zero means TorBox is not set up, and only cached releases count.
	TorBoxMaxActive int
	// TorBox resolves season packs into their episodes; nil leaves packs out.
	TorBox TorBox
	Log    *slog.Logger
	Tuning Tuning
}

// Live is what a saved setting can change while the scheduler runs; a
// pass that has begun finishes with the Live it started with.
type Live struct {
	DryRun          bool
	Profiles        config.ProfileSet
	TorBoxMaxActive int
	TorBox          TorBox
}

// Scheduler searches for what is missing. Every time it reads is the
// catalog's clock, which tests control.
type Scheduler struct {
	cat    *catalog.Store
	src    Source
	tmdb   TMDB
	tr     Transfers
	live   atomic.Pointer[Live]
	log    *slog.Logger
	tick   time.Duration
	onPass func()
	wake   chan struct{}
	// cur is the Live of the pass under way; it is only used under mu.
	cur *Live

	mu         sync.Mutex
	lastSearch time.Time
	// deferred are the targets whose search found only an uncached release
	// while TorBox had no place for it. They wait, unsearched, until one opens.
	deferred map[slot]bool
}

type slot struct {
	titleID        string
	season, number int
}

func New(o Options) *Scheduler {
	log := o.Log
	if log == nil {
		log = slog.New(slog.DiscardHandler)
	}
	tick := o.Tuning.Tick
	if tick == 0 {
		tick = FallbackTick
	}
	s := &Scheduler{
		cat: o.Catalog, src: o.Source, tmdb: o.TMDB, tr: o.Transfers, log: log,
		tick: tick, onPass: o.Tuning.OnPass, wake: make(chan struct{}, 1), deferred: map[slot]bool{},
	}
	s.SetLive(Live{DryRun: o.DryRun, Profiles: o.Profiles, TorBoxMaxActive: o.TorBoxMaxActive, TorBox: o.TorBox})
	s.cur = s.live.Load()
	return s
}

// SetLive replaces what saved settings change; the next pass uses it.
func (s *Scheduler) SetLive(l Live) {
	s.live.Store(&l)
	s.Wake()
}

// Wake makes the loop look for work now, as Search now does.
func (s *Scheduler) Wake() {
	select {
	case s.wake <- struct{}{}:
	default:
	}
}

// Run works until ctx ends. It sleeps until the soonest moment the
// catalog says something comes due, and wakes at once when the catalog
// changes or Wake is called, so an idle scheduler does not touch the
// database.
func (s *Scheduler) Run(ctx context.Context) {
	if s.tick < 0 {
		<-ctx.Done()
		return
	}
	changes, stop := s.cat.Changes()
	defer stop()
	timer := time.NewTimer(s.tick)
	defer timer.Stop()
	for {
		next := s.step(ctx)
		if s.onPass != nil {
			s.onPass()
		}
		wait := s.tick
		if !next.IsZero() {
			wait = min(wait, max(next.Sub(s.cat.Now()), minSleep))
		}
		timer.Reset(wait)
		select {
		case <-ctx.Done():
			return
		case <-s.wake:
		case <-changes:
		case <-timer.C:
		}
	}
}

// Step does one pass: it refreshes at most one series' episode list and
// makes at most one search, so a slow TMDB or AIOStreams delays the loop by
// one call and never by a queue of them.
func (s *Scheduler) Step(ctx context.Context) { s.step(ctx) }

// step is Step, and says when the next pass is due: the zero time when
// nothing is known to be waiting on the clock.
func (s *Scheduler) step(ctx context.Context) time.Time {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.cur = s.live.Load()
	s.refreshOne(ctx)
	s.searchOne(ctx)
	now := s.cat.Now()
	// Targets spent for today's budget come back with the next day.
	next := catalog.NextBudgetDay(now)
	if !s.lastSearch.IsZero() && now.Before(s.lastSearch.Add(SearchGap)) {
		next = s.lastSearch.Add(SearchGap)
	}
	due, err := s.cat.NextDue(ctx, now)
	if err != nil {
		s.logErr(ctx, "cannot look for when work is next due", err)
		return time.Time{}
	}
	if !due.IsZero() && due.Before(next) {
		next = due
	}
	return next
}

func (s *Scheduler) refreshOne(ctx context.Context) {
	now := s.cat.Now()
	due, err := s.cat.RefreshDue(ctx, now)
	if err != nil {
		s.logErr(ctx, "cannot look for series to refresh", err)
		return
	}
	if len(due) == 0 {
		return
	}
	r := due[0]
	d, err := s.tmdb.Details(ctx, "series", r.TMDBID)
	if err != nil {
		if ctx.Err() != nil {
			return
		}
		s.log.Warn("cannot refresh a series' episodes", "title", r.TitleID, "err", err)
		s.ignoreGone(s.cat.DeferRefresh(ctx, r.TitleID, now.Add(RefreshRetry)))
		return
	}
	ref := catalog.Refresh{IMDbID: d.IMDbID, TVDBID: d.TVDBID, DueAt: now.Add(catalog.RefreshEvery)}
	for _, e := range d.DatedEpisodes() {
		ref.Episodes = append(ref.Episodes, catalog.NewEpisode(e))
	}
	if err := s.cat.ApplyRefresh(ctx, r.TitleID, ref); err != nil {
		s.ignoreGone(err)
	}
}

func (s *Scheduler) searchOne(ctx context.Context) {
	now := s.cat.Now()
	if ctx.Err() != nil || (!s.lastSearch.IsZero() && now.Before(s.lastSearch.Add(SearchGap))) {
		return
	}
	failures, until, err := s.cat.SourceBackoff(ctx)
	if err != nil {
		s.logErr(ctx, "cannot read the source backoff", err)
		return
	}
	if now.Before(until) {
		return
	}
	targets, err := s.cat.Targets(ctx, now)
	if err != nil {
		s.logErr(ctx, "cannot look for what to search", err)
		return
	}
	day := catalog.BudgetDay(now)
	used := map[slot]int{}
	waiting, err := s.torboxFull(ctx)
	if err != nil {
		s.logErr(ctx, "cannot count the torrents TorBox is fetching", err)
		return
	}
	for _, t := range targets {
		if waiting && s.deferred[slot{t.TitleID, t.Season, t.Number}] {
			continue
		}
		if t.FollowUp && !t.Forced && s.failedLocally(ctx, t) {
			// The same release would be chosen again: wait like any other title.
			s.backOff(ctx, now, t, "")
			continue
		}
		if catalog.CountsAgainstBudget(t.Forced, t.FollowUp) {
			k := slot{t.TitleID, t.Season, t.Number}
			n, ok := used[k]
			if !ok {
				if n, err = s.cat.SearchesToday(ctx, t.TitleID, t.Season, t.Number, day); err != nil {
					s.logErr(ctx, "cannot read a search budget", err)
					return
				}
				used[k] = n
			}
			if catalog.BudgetSpent(n) {
				continue
			}
		}
		s.search(ctx, now, t, failures)
		return
	}
}

// torboxFull reports whether TorBox has no place for another uncached
// download. When it has one again, every deferred target is searched afresh.
func (s *Scheduler) torboxFull(ctx context.Context) (bool, error) {
	if s.cur.TorBoxMaxActive == 0 || len(s.deferred) == 0 {
		return false, nil
	}
	n, err := s.cat.UncachedActive(ctx)
	if err != nil {
		return false, err
	}
	if n < s.cur.TorBoxMaxActive {
		clear(s.deferred)
		s.cat.ReleaseHolds()
		return false, nil
	}
	return true, nil
}

// failedLocally reports whether the target's last download failed on
// marquee's side, which does not blocklist the release.
func (s *Scheduler) failedLocally(ctx context.Context, t catalog.Target) bool {
	ds, err := s.cat.FinishedDownloads(ctx, t.TitleID)
	if err != nil {
		s.logErr(ctx, "cannot read a title's downloads", err)
		return false
	}
	for _, d := range ds {
		if d.Season == t.Season && d.Number == t.Number {
			return d.Reason == pipeline.ReasonLocalError
		}
	}
	return false
}

func (s *Scheduler) search(ctx context.Context, now time.Time, t catalog.Target, failures int) {
	id, ok := sourceID(t)
	if !ok {
		s.log.Warn("a series has neither a TVDB nor an IMDb id", "title", t.TitleID)
		s.backOff(ctx, now, t, "Cannot search: TMDB lists neither a TVDB nor an IMDb id for this series.")
		return
	}
	s.lastSearch = now
	defer s.cat.Searching(t.TitleID, t.Season, t.Number)()
	streams, err := s.src.Search(ctx, t.Kind, id)
	if err != nil {
		if ctx.Err() == nil {
			s.sourceFailed(ctx, now, t, failures, err)
		}
		return
	}
	if failures > 0 {
		s.logErr(ctx, "cannot record that the source answers", s.cat.SetSourceBackoff(ctx, 0, time.Time{}))
	}
	if catalog.CountsAgainstBudget(t.Forced, t.FollowUp) {
		s.ignoreGone(s.cat.CountSearch(ctx, t.TitleID, t.Season, t.Number, catalog.BudgetDay(now)))
	}
	blocked, err := s.cat.Blocklist(ctx)
	if err != nil {
		s.logErr(ctx, "cannot read the skipped releases", err)
		return
	}
	profile, name, fellBack := s.cur.Profiles.Resolve(t.Kind, t.Profile)
	if fellBack {
		s.log.Warn("a title names a profile the config does not define; using the default", "title", t.TitleID, "profile", t.Profile, "default", name)
	}
	var owned []int
	if t.Kind == "series" {
		if owned, err = s.cat.OwnedEpisodes(ctx, t.TitleID, t.Season); err != nil {
			s.logErr(ctx, "cannot read the episodes on disk", err)
			return
		}
	}
	var original string
	if chooser.NeedsOriginalLanguage(streams) {
		original = s.originalLanguage(ctx, t)
	}
	cc := chooser.Context{
		Kind: t.Kind, Season: t.Season, Episode: t.Number, OwnedEpisodes: owned, Profile: profile,
		OriginalLanguage: original, AllowUncached: s.cur.TorBoxMaxActive > 0, Blocklist: blocked, Now: now,
	}
	res := chooser.Choose(streams, cc)
	if !s.stillWanted(ctx, now, t) {
		return
	}
	var pick *chooser.Candidate
	for i, c := range res.Candidates {
		// An uncached release has no link until TorBox holds it.
		if c.Stream.URL.Reveal() != "" || !c.Stream.Cached {
			pick = &res.Candidates[i]
			break
		}
	}
	if s.tryPack(ctx, now, t, streams, cc, pick) {
		return
	}
	switch {
	// AIOStreams answers with nothing when its providers time out, so one such answer proves little.
	case len(streams) == 0 && !t.Forced && !t.FollowUp && t.Attempts == 0 && t.NextAt.IsZero():
		s.ignoreGone(s.cat.SetSchedule(ctx, t, catalog.Schedule{NextAt: s.cat.Now().Add(FirstRetryDelay)}))
	case pick == nil:
		s.backOff(ctx, now, t, nothingUsable(len(streams), res.Dropped))
	case s.cur.DryRun:
		s.wouldGrab(ctx, now, t, *pick)
	case !pick.Stream.Cached && s.noRoomOnTorBox(ctx):
		s.deferTarget(ctx, t, now)
	default:
		s.grab(ctx, now, t, *pick)
	}
}

// originalLanguage is TMDB's code for the title's original language, or
// empty when it cannot be had, which the chooser reads as nothing to judge
// an unlabelled release by. It is asked once and kept with the title's
// other names, where subfit's identity lookup finds it too.
func (s *Scheduler) originalLanguage(ctx context.Context, t catalog.Target) string {
	kept, err := s.cat.TitleNamesOf(ctx, t.TitleID)
	if err != nil {
		s.logErr(ctx, "cannot read a title's original language", err)
		return ""
	}
	if kept != nil {
		return kept.OriginalLanguage
	}
	if s.tmdb == nil {
		return ""
	}
	n, err := s.tmdb.Names(ctx, t.Kind, t.TMDBID, t.Title)
	if err != nil {
		if ctx.Err() == nil {
			s.log.Warn("cannot ask TMDB for a title's original language", "title", t.TitleID, "err", err)
		}
		return ""
	}
	s.logErr(ctx, "cannot keep a title's original language", s.cat.SetTitleNames(ctx, t.TitleID, catalog.TitleNames{OriginalLanguage: n.OriginalLanguage, AlternativeTitles: n.AlternativeTitles}))
	return n.OriginalLanguage
}

func (s *Scheduler) noRoomOnTorBox(ctx context.Context) bool {
	n, err := s.cat.UncachedActive(ctx)
	if err != nil {
		s.logErr(ctx, "cannot count the torrents TorBox is fetching", err)
		return true
	}
	return n >= s.cur.TorBoxMaxActive
}

// deferTarget sets a target aside until TorBox has a place for its release.
// It is neither a search that found nothing, which would back off, nor one
// that was spent, so the budget is given back.
func (s *Scheduler) deferTarget(ctx context.Context, t catalog.Target, now time.Time) {
	s.deferred[slot{t.TitleID, t.Season, t.Number}] = true
	s.cat.Hold(t.TitleID, t.Season, t.Number)
	if catalog.CountsAgainstBudget(t.Forced, t.FollowUp) {
		s.ignoreGone(s.cat.RefundSearch(ctx, t.TitleID, t.Season, t.Number, catalog.BudgetDay(now)))
	}
	s.log.Info("an uncached release waits for a free place on TorBox", "title", t.TitleID)
}

// stillWanted checks that the target was not unmonitored, removed or
// started downloading while its search was in flight.
func (s *Scheduler) stillWanted(ctx context.Context, now time.Time, t catalog.Target) bool {
	due, err := s.cat.Targets(ctx, now)
	if err != nil {
		s.logErr(ctx, "cannot look for what to search", err)
		return false
	}
	for _, d := range due {
		if d.TitleID == t.TitleID && d.Season == t.Season && d.Number == t.Number {
			return true
		}
	}
	return false
}

func (s *Scheduler) wouldGrab(ctx context.Context, now time.Time, t catalog.Target, c chooser.Candidate) {
	s.wouldGrabAs(ctx, now, t, c.ID, "Would download "+releaseName(c.Stream)+". Dry run is on, so nothing was.")
}

func (s *Scheduler) wouldGrabAs(ctx context.Context, now time.Time, t catalog.Target, id, message string) {
	last, had, err := s.cat.LastWouldGrab(ctx, t.TitleID, t.Season, t.Number)
	if err != nil {
		s.logErr(ctx, "cannot read the last decision", err)
		return
	}
	if !had || last != id {
		s.note(ctx, t, catalog.Activity{Kind: catalog.ActivityWouldGrab, Message: message, ReleaseID: id})
	}
	// Nothing is downloaded, so the title stays missing: look again daily
	// rather than on the steps of a title that finds nothing.
	daily := len(backoff) - 1
	s.ignoreGone(s.cat.SetSchedule(ctx, t, catalog.Schedule{Attempts: daily, NextAt: now.Add(step(backoff, daily)), ClearForced: t.Forced}))
}

func (s *Scheduler) grab(ctx context.Context, now time.Time, t catalog.Target, c chooser.Candidate) {
	st := c.Stream
	job := pipeline.Job{
		TitleID: t.TitleID, Season: t.Season, Number: t.Number,
		Release:     catalog.ReleaseID{InfoHash: st.InfoHash, FileName: st.Filename, Size: st.Size},
		ReleaseName: releaseName(st), URL: st.URL, Uncached: !st.Cached, Picked: true,
	}
	if p := st.ParsedFile; p != nil {
		job.Resolution, job.Quality = p.Resolution, p.Quality
		job.Covered = chooser.CoveredEpisodes(st, t.Season)
	}
	d, err := s.tr.Enqueue(ctx, job)
	switch {
	case errors.Is(err, catalog.ErrActiveDownload) && d.ID != "" && d.Number != t.Number && !slices.Contains(d.Covered, t.Number):
		// The release collides with a download of another episode it covers. A
		// follow-up would skip backoff and the budget and search the target every gap.
		// A zero download (the busy one ended meanwhile) is not that collision.
		s.backOff(ctx, now, t, "")
	case err == nil, errors.Is(err, catalog.ErrActiveDownload):
		// The download failing leads straight to a new search, which skips the blocklisted release.
		s.ignoreGone(s.cat.SetSchedule(ctx, t, catalog.Schedule{Attempts: t.Attempts, FollowUp: true, ClearForced: t.Forced}))
	case errors.Is(err, pipeline.ErrBadJob):
		s.log.Warn("a title changed under a search", "title", t.TitleID)
		if t.Forced {
			s.ignoreGone(s.cat.SetSchedule(ctx, t, catalog.Schedule{Attempts: t.Attempts, NextAt: t.NextAt, FollowUp: t.FollowUp, ClearForced: true}))
		}
	default:
		if ctx.Err() == nil {
			s.log.Error("cannot queue a download", "title", t.TitleID, "err", err)
			s.backOff(ctx, now, t, "")
		}
	}
}

// backOff schedules the target's next search after one that found nothing,
// and says so on Activity when message is not empty. A search the owner
// asked for does not move a schedule that is still in the future.
func (s *Scheduler) backOff(ctx context.Context, now time.Time, t catalog.Target, message string) {
	sc := catalog.Schedule{Attempts: t.Attempts + 1, NextAt: now.Add(step(backoff, t.Attempts)), ClearForced: t.Forced}
	if t.Forced && !t.FollowUp && t.NextAt.After(now) {
		sc.Attempts, sc.NextAt = t.Attempts, t.NextAt
	} else if message != "" {
		message += " Searching again in " + plain(step(backoff, t.Attempts)) + "."
	}
	if message != "" {
		s.note(ctx, t, catalog.Activity{Kind: catalog.ActivitySearched, Message: message})
	}
	s.ignoreGone(s.cat.SetSchedule(ctx, t, sc))
}

func (s *Scheduler) sourceFailed(ctx context.Context, now time.Time, t catalog.Target, failures int, err error) {
	wait := step(sourceBackoff, failures)
	s.log.Warn("the source failed a search", "title", t.TitleID, "failures", failures+1, "err", err)
	if err := s.cat.SetSourceBackoff(ctx, failures+1, now.Add(wait)); err != nil {
		s.logErr(ctx, "cannot record the source backoff", err)
		return
	}
	// One entry per outage, not one per attempt.
	if failures == 0 {
		s.note(ctx, t, catalog.Activity{
			Kind: catalog.ActivityFailed, Reason: "source_down",
			Message: sourceMessage(err) + " Searching again in " + plain(wait) + ".",
		})
	}
}

func sourceMessage(err error) string {
	switch {
	case errors.Is(err, aiostreams.ErrRateLimited):
		return "AIOStreams is rate-limiting requests."
	case errors.Is(err, aiostreams.ErrRejected):
		return "AIOStreams did not accept the manifest URL; check it in Settings → Sources."
	}
	return "AIOStreams is not answering."
}

func sourceID(t catalog.Target) (string, bool) {
	if t.Kind == "movie" {
		return aiostreams.MovieID(t.IMDbID, t.TMDBID), true
	}
	return aiostreams.EpisodeID(t.TVDBID, t.IMDbID, t.Season, t.Number)
}

func releaseName(s aiostreams.Stream) string {
	if s.Filename != "" {
		return s.Filename
	}
	return s.FolderName
}

// nothingUsable says in words why a search left nothing to download.
func nothingUsable(found int, dropped []chooser.Drop) string {
	if found == 0 {
		return "Searched and found no releases."
	}
	counts := map[chooser.Reason]int{}
	for _, d := range dropped {
		counts[d.Reason]++
	}
	var why []string
	for _, r := range []struct {
		reason chooser.Reason
		label  string
	}{
		{chooser.NotCached, "not cached"}, {chooser.NotVideo, "not a video"}, {chooser.TooSmall, "too small"},
		{chooser.WrongEpisode, "wrong episode"}, {chooser.ProfileRejected, "rejected by profile"},
		{chooser.AudioLanguage, "wrong audio language"}, {chooser.AudioLanguageUnknown, "audio language unknown"},
		{chooser.Blocklisted, "skipped before"},
	} {
		if n := counts[r.reason]; n > 0 {
			why = append(why, fmt.Sprintf("%d %s", n, r.label))
		}
	}
	msg := fmt.Sprintf("Found %d releases; none fit the profile", found)
	if found == 1 {
		msg = "Found 1 release; it does not fit the profile"
	}
	if len(why) > 0 {
		msg += " ("
		for i, w := range why {
			if i > 0 {
				msg += ", "
			}
			msg += w
		}
		msg += ")"
	}
	return msg + "."
}

// plain is a wait in words: "15 minutes", "1 hour", "1 day".
func plain(d time.Duration) string {
	n, unit := int(d/time.Minute), "minute"
	switch {
	case d >= 24*time.Hour:
		n, unit = int(d/(24*time.Hour)), "day"
	case d >= time.Hour:
		n, unit = int(d/time.Hour), "hour"
	}
	if n == 1 {
		return fmt.Sprintf("1 %s", unit)
	}
	return fmt.Sprintf("%d %ss", n, unit)
}

// note writes an Activity entry for the target; failing to is only logged,
// because the search it describes has happened.
func (s *Scheduler) note(ctx context.Context, t catalog.Target, a catalog.Activity) {
	a.TitleID, a.Season, a.Number = t.TitleID, t.Season, t.Number
	s.ignoreGone(s.cat.AddActivity(ctx, a))
}

// ignoreGone logs a database error, except that a title removed while
// the scheduler worked on it is no error at all.
func (s *Scheduler) ignoreGone(err error) {
	if err != nil && !errors.Is(err, catalog.ErrNotFound) && !errors.Is(err, context.Canceled) {
		s.log.Error("scheduler cannot record its work", "err", err)
	}
}

func (s *Scheduler) logErr(ctx context.Context, what string, err error) {
	if err != nil && ctx.Err() == nil {
		s.log.Error(what, "err", err)
	}
}
