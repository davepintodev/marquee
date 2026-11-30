// Package app wires configuration, checks and the HTTP server together.
package app

import (
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"net"
	"net/http"
	"path/filepath"
	"strconv"
	"time"

	"github.com/davepintodev/marquee/internal/adopter"
	"github.com/davepintodev/marquee/internal/aiostreams"
	"github.com/davepintodev/marquee/internal/catalog"
	"github.com/davepintodev/marquee/internal/config"
	"github.com/davepintodev/marquee/internal/download"
	"github.com/davepintodev/marquee/internal/fake"
	"github.com/davepintodev/marquee/internal/httpapi"
	"github.com/davepintodev/marquee/internal/importer"
	"github.com/davepintodev/marquee/internal/metadata"
	"github.com/davepintodev/marquee/internal/omdb"
	"github.com/davepintodev/marquee/internal/pipeline"
	"github.com/davepintodev/marquee/internal/scheduler"
	"github.com/davepintodev/marquee/internal/server"
	"github.com/davepintodev/marquee/internal/subfit"
	"github.com/davepintodev/marquee/internal/torbox"
)

// Options are the seams tests use to replace what the outside world
// provides. The zero value is production.
type Options struct {
	// Now judges which episodes have aired; nil is the system clock.
	Now func() time.Time
	// TMDBAPIBase and TMDBImageBase replace TMDB's hosts; empty is TMDB.
	TMDBAPIBase, TMDBImageBase string
	// TMDBTimeout bounds a wait on TMDB; zero is ten seconds.
	TMDBTimeout time.Duration
	// TMDBImageTimeout bounds one whole image download; zero is thirty seconds.
	TMDBImageTimeout time.Duration
	// OMDbBase replaces OMDb's address and OMDbTimeout bounds a wait on it; zero values are production.
	OMDbBase    string
	OMDbTimeout time.Duration
	// AIOStreamsTimeout bounds one AIOStreams search; zero is ninety seconds.
	AIOStreamsTimeout time.Duration
	// TorBoxAPIBase replaces TorBox's API address; empty is TorBox.
	TorBoxAPIBase string
	// TorBoxPoll is how often a caching torrent is looked at; zero is fifteen seconds.
	TorBoxPoll time.Duration
	// TorBoxNow is the clock the TorBox stall and lifetime limits are judged
	// by; nil is the system clock.
	TorBoxNow func() time.Time
	// SubfitTimeout bounds one webhook to subfit; zero is five seconds.
	SubfitTimeout time.Duration
	// SubfitCloseGrace is how long shutdown lets a webhook in flight finish;
	// zero is two seconds.
	SubfitCloseGrace time.Duration
	// Sleep waits out a TMDB rate limit; nil really sleeps.
	Sleep func(ctx context.Context, d time.Duration) error
	// Transfers tunes the download pipeline; the zero value is production.
	Transfers pipeline.Tuning
	// OnPipeline is called with the download manager once it is built,
	// before it starts; tests use it to queue a release, as the scheduler will.
	OnPipeline func(*pipeline.Manager)
	// OnAdopted is called once the first-run adoption has finished, with
	// its error, or with nil when an earlier run had already completed it.
	OnAdopted func(error)
	// RescanTick makes the timer of the library rescan from its configured
	// interval, and returns what stops it; nil is a time.Ticker.
	RescanTick func(interval time.Duration) (ticks <-chan time.Time, stop func())
	// HealthTimeout bounds each probe of a Health read; zero is eight seconds.
	HealthTimeout time.Duration
	// Scheduler tunes the scheduler; the zero value is production.
	Scheduler scheduler.Tuning
	// OnScheduler is called with the scheduler once it is built; tests
	// drive it with Step.
	OnScheduler func(*scheduler.Scheduler)
	// EventsEvery is how often the live event stream looks for changes;
	// zero is one second.
	EventsEvery time.Duration
}

// Run loads and checks the configuration, then serves until ctx ends.
// ready, if set, is called with the bound address once the listener is up.
func Run(ctx context.Context, getenv func(string) string, logOut io.Writer, ui fs.FS, ready func(net.Addr)) error {
	return RunWith(ctx, Options{}, getenv, logOut, ui, ready)
}

// RunWith is Run with the seams of opts.
func RunWith(ctx context.Context, opts Options, getenv func(string) string, logOut io.Writer, ui fs.FS, ready func(net.Addr)) error {
	log := slog.New(slog.NewTextHandler(logOut, nil))

	var (
		listen string
		token  config.Secret
		lookup config.Secret
		api    http.Handler
		closer func()
		msg    string
		attrs  []any
	)
	fakeMode := false
	if v := getenv("MARQUEE_FAKE"); v != "" {
		b, err := strconv.ParseBool(v)
		if err != nil {
			return errors.New("MARQUEE_FAKE must be true or false")
		}
		fakeMode = b
	}
	if fakeMode {
		listen = getenv("MARQUEE_LISTEN")
		if listen == "" {
			listen = ":8080"
		}
		token = config.Secret(getenv("MARQUEE_API_TOKEN"))
		lookup = config.Secret(getenv("MARQUEE_SUBFIT_TOKEN"))
		f := fake.New(fake.Options{ArtDir: getenv("MARQUEE_FAKE_ART_DIR"), TorBox: getenv("MARQUEE_FAKE_TORBOX") != ""})
		defer f.Close()
		api, closer = f, f.Close
		msg = "marquee starting in fake mode: the API serves committed fixtures and nothing is downloaded; TMDB key, library paths and the other essential settings are not required"
	} else {
		cfg, err := config.Load(getenv)
		if err != nil {
			return err
		}
		if err := cfg.CheckPaths(); err != nil {
			return err
		}
		store, err := catalog.Open(cfg.DataDir, opts.Now)
		if err != nil {
			return err
		}
		defer func() { _ = store.Close() }()
		reset, err := store.RecordRunMode(context.Background(), cfg.DryRun)
		if err != nil {
			return err
		}
		if reset {
			log.Info("left dry-run: search backoffs and the daily search budget were reset")
		}
		// Dry-run never changes the library, so subfit has nothing to be told.
		var subfitHooks *subfit.Client
		if cfg.SubfitURL != "" && !cfg.DryRun {
			subfitHooks, err = subfit.New(subfit.Options{URL: cfg.SubfitURL, Timeout: opts.SubfitTimeout, CloseGrace: opts.SubfitCloseGrace, Log: log})
			if err != nil {
				return fmt.Errorf("MARQUEE_SUBFIT_URL %w", err)
			}
			// Closed last of what can send, so an event from a download that finishes while stopping still goes out.
			defer subfitHooks.Close()
		}
		// Reading subfit changes nothing, so a dry-run reads it too.
		var subtitles httpapi.Subtitles
		if cfg.SubfitURL != "" {
			reader, err := subfit.NewReader(subfit.Options{URL: cfg.SubfitURL, Timeout: opts.SubfitTimeout})
			if err != nil {
				return fmt.Errorf("MARQUEE_SUBFIT_URL %w", err)
			}
			subtitles = reader
		}
		var tbClient *torbox.Client
		popts := pipeline.Options{
			Catalog: store, JellyfinURL: cfg.JellyfinURL, JellyfinKey: cfg.JellyfinKey, Subfit: subfitHooks,
			MoviesPath: cfg.MoviesPath, SeriesPath: cfg.SeriesPath, TempPath: cfg.TempPath,
			Log: log, Tuning: opts.Transfers,
		}
		if cfg.TorBoxAPIKey != "" {
			if tbClient, err = torbox.New(torbox.Options{APIKey: cfg.TorBoxAPIKey, Base: opts.TorBoxAPIBase}); err != nil {
				return fmt.Errorf("MARQUEE_TORBOX_API_KEY: %w", err)
			}
			tbHTTP := opts.Transfers.Download
			if tbHTTP.Log == nil {
				tbHTTP.Log = log
			}
			now := opts.TorBoxNow
			if now == nil {
				now = opts.Now
			}
			popts.Downloader = download.NewTorBox(download.TorBoxOptions{
				Client: tbClient, HTTP: download.NewHTTP(tbHTTP), Poll: opts.TorBoxPoll,
				StallTimeout: cfg.TorBoxStallTimeout, MaxLifetime: cfg.TorBoxMaxLifetime, Now: now, Log: log,
			})
			popts.TorBoxMaxActive = cfg.TorBoxMaxActive
			if cfg.TorBoxDeleteOnComplete {
				popts.TorBoxCleanup = tbClient
			}
		}
		transfers := pipeline.New(popts)
		if opts.OnPipeline != nil {
			opts.OnPipeline(transfers)
		}
		// Dry-run never downloads or writes to the library, so the queue is not worked at all.
		if !cfg.DryRun {
			transfersCtx, stopTransfers := context.WithCancel(context.Background())
			transfersDone := make(chan struct{})
			go func() {
				defer close(transfersDone)
				transfers.Run(transfersCtx)
			}()
			// The database closes after this: a download in flight must stop and save its progress first.
			defer func() {
				stopTransfers()
				<-transfersDone
			}()
		}
		tmdb := metadata.New(metadata.Options{
			APIBase: opts.TMDBAPIBase, ImageBase: opts.TMDBImageBase, Key: cfg.TMDBKey,
			Timeout: opts.TMDBTimeout, ImageTimeout: opts.TMDBImageTimeout, Sleep: opts.Sleep,
		})
		source, err := aiostreams.New(aiostreams.Options{Manifest: cfg.AIOStreamsManifestURL, Timeout: opts.AIOStreamsTimeout})
		if err != nil {
			return fmt.Errorf("MARQUEE_AIOSTREAMS_MANIFEST_URL %w", err)
		}
		// Scans read the library and record it; they run whatever the dry-run
		// setting says, since they never write to the library.
		scanner := adopter.New(adopter.Options{
			Catalog: store, TMDB: tmdb, MoviesPath: cfg.MoviesPath, SeriesPath: cfg.SeriesPath, Log: log,
		})
		adoptCtx, stopAdopt := context.WithCancel(context.Background())
		adoptDone := make(chan struct{})
		go func() {
			defer close(adoptDone)
			err := scanner.Run(adoptCtx)
			if err != nil && adoptCtx.Err() == nil {
				log.Error("library adoption stopped; it will run again at the next start", "err", err)
			}
			if opts.OnAdopted != nil {
				opts.OnAdopted(err)
			}
			if cfg.RescanInterval > 0 {
				rescanEvery(adoptCtx, scanner, cfg.RescanInterval, opts.RescanTick, log)
			}
		}()
		// The database closes after this: a run in flight must stop first.
		defer func() {
			stopAdopt()
			<-adoptDone
		}()
		sopts := scheduler.Options{
			Catalog: store, Source: source, TMDB: tmdb, Transfers: transfers, DryRun: cfg.DryRun, Profiles: cfg.ProfileSet(),
			TorBoxMaxActive: popts.TorBoxMaxActive, Log: log, Tuning: opts.Scheduler,
		}
		if tbClient != nil {
			sopts.TorBox = tbClient
		}
		sched := scheduler.New(sopts)
		if tbClient != nil {
			transfers.SetPacks(sched)
		}
		if opts.OnScheduler != nil {
			opts.OnScheduler(sched)
		}
		schedCtx, stopSched := context.WithCancel(context.Background())
		schedDone := make(chan struct{})
		go func() {
			defer close(schedDone)
			sched.Run(schedCtx)
		}()
		// A search in flight must stop before the database closes.
		defer func() {
			stopSched()
			<-schedDone
		}()
		listen = cfg.Listen
		token, lookup = cfg.APIToken, cfg.SubfitToken
		streamsStop := make(chan struct{})
		closer = func() { close(streamsStop) }
		var jellyfin httpapi.Pinger
		if cfg.JellyfinURL != "" {
			jellyfin = importer.NewJellyfin(cfg.JellyfinURL, cfg.JellyfinKey, opts.HealthTimeout)
		}
		var tbPing httpapi.Pinger
		if tbClient != nil {
			tbPing = tbClient
		}
		var scores httpapi.Scorer
		if cfg.OMDbKey != "" {
			scores = omdb.New(omdb.Options{Base: opts.OMDbBase, Key: cfg.OMDbKey, Timeout: opts.OMDbTimeout})
		}
		api = httpapi.New(httpapi.Deps{
			Catalog: store, Transfers: transfers, TMDB: tmdb, OMDb: scores, Source: source, Scanner: scanner, Now: opts.Now, Log: log, DryRun: cfg.DryRun, Wake: sched.Wake,
			Paths: cfg.Paths(), Profiles: cfg.ProfileSet(), Subfit: subfitHooks, Subtitles: subtitles, Jellyfin: jellyfin, TorBox: tbPing, HealthTimeout: opts.HealthTimeout,
			Images:      metadata.NewImages(filepath.Join(cfg.DataDir, "images"), metadata.DefaultCacheBytes, tmdb),
			EventsEvery: opts.EventsEvery, Stop: streamsStop,
		})
		msg, attrs = "marquee starting", []any{"config", cfg}
	}

	ln, err := net.Listen("tcp", listen)
	if err != nil {
		return fmt.Errorf("MARQUEE_LISTEN: cannot listen on %s: %w", listen, err)
	}
	srv := &http.Server{Handler: server.New(ui, httpapi.RequireToken(token, lookup, api)), ReadHeaderTimeout: 10 * time.Second}
	// Shutdown waits for handlers, and an event stream only returns once it is told to stop.
	srv.RegisterOnShutdown(closer)

	log.Info(msg, append([]any{"addr", ln.Addr().String()}, attrs...)...)
	if ready != nil {
		ready(ln.Addr())
	}

	errc := make(chan error, 1)
	go func() { errc <- srv.Serve(ln) }()
	select {
	case err := <-errc:
		if errors.Is(err, http.ErrServerClosed) {
			return nil
		}
		return err
	case <-ctx.Done():
	}
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil && !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}

// rescanEvery scans the library on every tick until ctx ends. A scan that
// fails is logged and tried again at the next tick.
func rescanEvery(ctx context.Context, scanner *adopter.Adopter, every time.Duration, tick func(time.Duration) (<-chan time.Time, func()), log *slog.Logger) {
	var ticks <-chan time.Time
	if tick != nil {
		var stop func()
		ticks, stop = tick(every)
		defer stop()
	} else {
		t := time.NewTicker(every)
		defer t.Stop()
		ticks = t.C
	}
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticks:
			if _, err := scanner.ScanAll(ctx); err != nil && ctx.Err() == nil {
				log.Error("library rescan stopped; it will run again at the next tick", "err", err)
			}
		}
	}
}
