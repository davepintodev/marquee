package app

import (
	"context"
	"fmt"
	"log/slog"

	"github.com/davepintodev/marquee/internal/aiostreams"
	"github.com/davepintodev/marquee/internal/catalog"
	"github.com/davepintodev/marquee/internal/config"
	"github.com/davepintodev/marquee/internal/download"
	"github.com/davepintodev/marquee/internal/httpapi"
	"github.com/davepintodev/marquee/internal/importer"
	"github.com/davepintodev/marquee/internal/metadata"
	"github.com/davepintodev/marquee/internal/omdb"
	"github.com/davepintodev/marquee/internal/pipeline"
	"github.com/davepintodev/marquee/internal/scheduler"
	"github.com/davepintodev/marquee/internal/subfit"
	"github.com/davepintodev/marquee/internal/torbox"
)

// services is everything a saved setting changes while marquee runs. It
// builds the pieces that depend on the configuration and hands them to the
// parts that use them, at start and again after every save.
type services struct {
	opts  Options
	log   *slog.Logger
	store *catalog.Store

	tmdb   *metadata.Client
	source *aiostreams.Client

	transfers *pipeline.Manager
	sched     *scheduler.Scheduler
	api       *httpapi.API

	// rescan is told when the rescan interval changed.
	rescan chan struct{}

	hooks    *subfit.Client
	hookURL  config.Secret
	hookMade bool
}

type liveSet struct {
	pipe  pipeline.Live
	sched scheduler.Live
	api   httpapi.Live
}

// subfitHooks returns the webhook client for cfg, reusing the running one
// while its address is the same. Dry-run never changes the library, so
// subfit has nothing to be told. It reports the client it replaced, which
// the caller closes once nothing sends to it any more.
func (s *services) subfitHooks(cfg config.Config) (current, replaced *subfit.Client, err error) {
	want := cfg.SubfitURL
	if cfg.DryRun {
		want = ""
	}
	if s.hookMade && s.hookURL == want {
		return s.hooks, nil, nil
	}
	var next *subfit.Client
	if want != "" {
		if next, err = subfit.New(subfit.Options{URL: want, Timeout: s.opts.SubfitTimeout, CloseGrace: s.opts.SubfitCloseGrace, Log: s.log}); err != nil {
			return s.hooks, nil, fmt.Errorf("subfit_url %w", err)
		}
	}
	replaced = s.hooks
	s.hooks, s.hookURL, s.hookMade = next, want, true
	return next, replaced, nil
}

// build makes the Live of every part from cfg.
func (s *services) build(cfg config.Config) (liveSet, *subfit.Client, error) {
	var l liveSet
	hooks, replaced, err := s.subfitHooks(cfg)
	if err != nil {
		return l, nil, err
	}
	l.pipe = pipeline.Live{
		DryRun: cfg.DryRun, JellyfinURL: cfg.JellyfinURL, JellyfinKey: cfg.JellyfinKey, Subfit: hooks,
	}
	l.sched = scheduler.Live{DryRun: cfg.DryRun, Profiles: cfg.ProfileSet()}
	l.api = httpapi.Live{DryRun: cfg.DryRun, Profiles: cfg.ProfileSet(), Subfit: hooks}

	if cfg.TorBoxAPIKey != "" {
		tbClient, err := torbox.New(torbox.Options{APIKey: cfg.TorBoxAPIKey, Base: s.opts.TorBoxAPIBase})
		if err != nil {
			return l, replaced, fmt.Errorf("torbox_api_key: %w", err)
		}
		tbHTTP := s.opts.Transfers.Download
		if tbHTTP.Log == nil {
			tbHTTP.Log = s.log
		}
		now := s.opts.TorBoxNow
		if now == nil {
			now = s.opts.Now
		}
		l.pipe.Downloader = download.NewTorBox(download.TorBoxOptions{
			Client: tbClient, HTTP: download.NewHTTP(tbHTTP), Poll: s.opts.TorBoxPoll,
			StallTimeout: cfg.TorBoxStallTimeout, MaxLifetime: cfg.TorBoxMaxLifetime, Now: now, Log: s.log,
		})
		l.pipe.TorBoxMaxActive = cfg.TorBoxMaxActive
		if cfg.TorBoxDeleteOnComplete {
			l.pipe.TorBoxCleanup = tbClient
		}
		l.sched.TorBoxMaxActive, l.sched.TorBox = cfg.TorBoxMaxActive, tbClient
		l.api.TorBox = tbClient
	}
	if cfg.JellyfinURL != "" {
		l.api.Jellyfin = importer.NewJellyfin(cfg.JellyfinURL, cfg.JellyfinKey, s.opts.HealthTimeout)
	}
	if cfg.OMDbKey != "" {
		l.api.OMDb = omdb.New(omdb.Options{Base: s.opts.OMDbBase, Key: cfg.OMDbKey, Timeout: s.opts.OMDbTimeout})
	}
	if cfg.SubfitURL != "" {
		// Reading subfit changes nothing, so a dry-run reads it too.
		reader, err := subfit.NewReader(subfit.Options{URL: cfg.SubfitURL, Timeout: s.opts.SubfitTimeout})
		if err != nil {
			return l, replaced, fmt.Errorf("subfit_url %w", err)
		}
		l.api.Subtitles = reader
	}
	return l, replaced, nil
}

// apply hands a new configuration to the running service. Work already
// running keeps the values it started with; nothing is cancelled.
func (s *services) apply(old, now config.Config) {
	s.tmdb.SetKey(now.TMDBKey)
	if err := s.source.SetManifest(now.AIOStreamsManifestURL); err != nil {
		s.log.Error("the saved AIOStreams manifest URL was not applied", "err", err)
	}
	if old.DryRun != now.DryRun {
		reset, err := s.store.RecordRunMode(context.Background(), now.DryRun)
		if err != nil {
			s.log.Error("cannot record the run mode", "err", err)
		}
		if reset {
			s.log.Info("left dry-run: search backoffs and the daily search budget were reset")
		}
	}
	l, replaced, err := s.build(now)
	if err != nil {
		s.log.Error("saved settings were not applied", "err", err)
		return
	}
	s.transfers.SetLive(l.pipe)
	s.sched.SetLive(l.sched)
	s.api.SetLive(l.api)
	if old.RescanInterval != now.RescanInterval {
		select {
		case s.rescan <- struct{}{}:
		default:
		}
	}
	// The old client stops taking events only now that nothing sends to it.
	replaced.Close()
}
