package httpapi

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"sync"
	"time"

	"github.com/davepintodev/marquee/internal/aiostreams"
	"github.com/davepintodev/marquee/internal/metadata"
	"github.com/davepintodev/marquee/internal/torbox"
)

// Pinger asks a service whether it answers, without changing anything.
type Pinger interface {
	Ping(ctx context.Context) error
}

const defaultHealthTimeout = 8 * time.Second

type check struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Status  string `json:"status"`
	Message string `json:"message"`
}

func healthy(id, name, msg string) check { return check{id, name, "ok", msg} }
func warn(id, name, msg string) check    { return check{id, name, "warning", msg} }
func failing(id, name, msg string) check { return check{id, name, "error", msg} }

type probeResult struct {
	aio, tmdb, jf, tb, sf check
}

// health probes every dependency, side by side and each bounded, so one
// hung service cannot hold the page; what the probes found is reused for a
// few seconds so a page polling Health does not ping every service each
// time. The probes only read: nothing is written to a library, nothing is
// refreshed, and no message repeats an address, a key or an error text
// from a client.
func (a *api) health(w http.ResponseWriter, r *http.Request) { a.healthWith(w, r, a.lv()) }

// healthWith answers Health for the settings lv, whose probes are kept
// apart from those of any other settings.
func (a *api) healthWith(w http.ResponseWriter, r *http.Request, lv *Live) {
	p, err := a.probes.get(r.Context(), strconv.FormatUint(lv.gen, 10), func(ctx context.Context) (probeResult, error) {
		return a.probe(ctx, lv), nil
	})
	if err != nil || r.Context().Err() != nil {
		return
	}
	library, temp := a.checkLibrary(), a.checkTemp()
	aio, tmdb, jf, tb, sf := p.aio, p.tmdb, p.jf, p.tb, p.sf
	if lv.Jellyfin != nil {
		jf = a.jellyfinRefreshed(r.Context(), jf)
	}

	checks := []check{}
	if lv.DryRun {
		checks = append(checks, warn("dry_run", "Dry run", "Dry run is on, so nothing downloads. Turn it off in Settings → Downloads."))
	}
	checks = append(checks, aio)
	if lv.TorBox != nil {
		checks = append(checks, tb)
	}
	checks = append(checks, tmdb, library, temp)
	if lv.Jellyfin != nil {
		checks = append(checks, jf)
	}
	if lv.Subtitles != nil {
		checks = append(checks, sf)
	}
	status := "ok"
	for _, c := range checks {
		if c.Status == "error" || (c.Status == "warning" && status == "ok") {
			status = c.Status
		}
	}

	problems, err := a.Catalog.LibraryProblems(r.Context())
	if err != nil {
		a.internal(w, r, err)
		return
	}
	movies, episodes, err := a.Catalog.LibraryTotals(r.Context())
	if err != nil {
		a.internal(w, r, err)
		return
	}
	type problemJSON struct {
		Path    string `json:"path"`
		Reason  string `json:"reason"`
		Message string `json:"message"`
	}
	library2 := make([]problemJSON, 0, len(problems))
	for _, p := range problems {
		library2 = append(library2, problemJSON(p))
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"status": status, "dryRun": lv.DryRun, "checks": checks, "libraryProblems": library2,
		"libraryTotals": map[string]map[string]int{
			"movies":   {"monitored": movies.Monitored, "onDisk": movies.OnDisk, "total": movies.Total},
			"episodes": {"monitored": episodes.Monitored, "onDisk": episodes.OnDisk, "total": episodes.Total},
		},
	})
}

func (a *api) probe(ctx context.Context, lv *Live) probeResult {
	timeout := a.HealthTimeout
	if timeout <= 0 {
		timeout = defaultHealthTimeout
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	var p probeResult
	var wg sync.WaitGroup
	probe := func(into *check, f func(context.Context) check) {
		wg.Go(func() { *into = f(ctx) })
	}
	probe(&p.aio, a.checkAIOStreams)
	probe(&p.tmdb, a.checkTMDB)
	if lv.TorBox != nil {
		probe(&p.tb, func(ctx context.Context) check { return a.checkTorBox(ctx, lv.TorBox) })
	}
	if lv.Jellyfin != nil {
		probe(&p.jf, func(ctx context.Context) check { return a.checkJellyfin(ctx, lv.Jellyfin) })
	}
	if lv.Subtitles != nil {
		probe(&p.sf, func(ctx context.Context) check { return a.checkSubfit(ctx, lv.Subtitles) })
	}
	wg.Wait()
	return p
}

func timedOut(err error) bool { return errors.Is(err, context.DeadlineExceeded) }

func (a *api) checkAIOStreams(ctx context.Context) check {
	const id, name = "aiostreams", "AIOStreams"
	err := a.Source.Ping(ctx)
	switch {
	case err == nil:
		return healthy(id, name, "Reachable.")
	case errors.Is(err, aiostreams.ErrRejected):
		return failing(id, name, "AIOStreams did not accept the manifest URL. Check it in Settings → Sources.")
	case errors.Is(err, aiostreams.ErrRateLimited):
		return warn(id, name, "AIOStreams is rate-limiting requests. Searches resume shortly.")
	case timedOut(err):
		return failing(id, name, "AIOStreams did not answer in time.")
	}
	return failing(id, name, "AIOStreams is not answering. Check that it is running and that the manifest URL in Settings → Sources is right.")
}

func (a *api) checkTMDB(ctx context.Context) check {
	const id, name = "tmdb", "TMDB"
	err := a.TMDB.Ping(ctx)
	switch {
	case err == nil:
		return healthy(id, name, "Key accepted.")
	case errors.Is(err, metadata.ErrRejected):
		return failing(id, name, "TMDB did not accept the API key. Replace it in Settings → Sources.")
	case errors.Is(err, metadata.ErrRateLimited):
		return warn(id, name, "TMDB is rate-limiting requests. Try again in a minute.")
	case timedOut(err):
		return failing(id, name, "TMDB did not answer in time.")
	}
	return failing(id, name, "TMDB is not answering; try again shortly.")
}

func (a *api) checkTorBox(ctx context.Context, tb Pinger) check {
	const id, name = "torbox", "TorBox"
	err := tb.Ping(ctx)
	switch {
	case err == nil:
		return healthy(id, name, "Key accepted.")
	case errors.Is(err, torbox.ErrRejected):
		return failing(id, name, "TorBox did not accept the API key. Replace it in Settings → Downloads. Uncached releases cannot be fetched.")
	case errors.Is(err, torbox.ErrRateLimited):
		return warn(id, name, "TorBox is rate-limiting requests. Try again in a minute.")
	case timedOut(err):
		return failing(id, name, "TorBox did not answer in time. Uncached releases cannot be fetched.")
	}
	return failing(id, name, "TorBox is not answering. Uncached releases cannot be fetched.")
}

func (a *api) checkLibrary() check {
	const id, name = "library_paths", "Library folders"
	if msg := a.Paths.LibraryProblem(); msg != "" {
		return failing(id, name, msg)
	}
	return healthy(id, name, "Movie and series folders are readable and writable.")
}

func (a *api) checkTemp() check {
	const id, name = "temp_path", "Download folder"
	if msg := a.Paths.TempProblem(); msg != "" {
		return failing(id, name, msg)
	}
	return healthy(id, name, "On the same drive as the library, so files move in instantly.")
}

// checkJellyfin pings Jellyfin; jellyfinRefreshed adds whether it refused
// the last refresh.
func (a *api) checkJellyfin(ctx context.Context, jf Pinger) check {
	const id, name = "jellyfin", "Jellyfin"
	if err := jf.Ping(ctx); err != nil {
		if timedOut(err) {
			return failing(id, name, "Jellyfin did not answer in time. Files still arrive, but Jellyfin will not show them until it rescans.")
		}
		return failing(id, name, "Cannot reach Jellyfin. Files still arrive, but Jellyfin will not show them until it rescans. Check the Jellyfin URL in Settings → Integrations.")
	}
	return healthy(id, name, "Reachable.")
}

// jellyfinRefreshed turns a reachable Jellyfin into a warning when it
// refused the last refresh, which the importer recorded. It is read on every
// request, unlike the ping, so a later import that succeeds clears it at once.
func (a *api) jellyfinRefreshed(ctx context.Context, ping check) check {
	if ping.Status != "ok" {
		return ping
	}
	if st, found, err := a.Catalog.GetComponentStatus(ctx, ping.ID); err == nil && found && !st.OK {
		return warn(ping.ID, ping.Name, st.Message)
	}
	return ping
}
