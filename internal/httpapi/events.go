package httpapi

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"sync"
	"time"

	"github.com/davepintodev/marquee/internal/catalog"
)

const (
	keepAliveEvery = 15 * time.Second
	// changeSettle is how long the hub waits after a change for the writes
	// that follow it before it looks.
	changeSettle = 20 * time.Millisecond
	// A client that falls this far behind is dropped; its browser reconnects and refetches.
	subscriberBuffer = 64
)

type event struct {
	name string
	data []byte
}

// hub turns the catalog's state into the contract's event stream. It looks
// at the catalog only when the catalog says it changed, and at the transfer
// manager's live bytes when a transfer ticks, and only while a client is
// listening; an idle marquee does nothing. The two things that change with
// the clock alone, a stalled download and an episode airing at midnight,
// have a timer set for their exact moment.
type hub struct {
	a *api

	mu     sync.Mutex
	subs   map[chan event]struct{}
	cancel context.CancelFunc
}

func newHub(a *api) *hub {
	return &hub{a: a, subs: map[chan event]struct{}{}}
}

// subscribe returns a channel of events and a function that ends the
// subscription. The first subscriber starts the watch, listening before
// the baseline is taken, so nothing that happens after is missed.
func (h *hub) subscribe(ctx context.Context) (<-chan event, func()) {
	ch := make(chan event, subscriberBuffer)
	h.mu.Lock()
	defer h.mu.Unlock()
	if len(h.subs) == 0 {
		runCtx, cancel := context.WithCancel(context.Background())
		h.cancel = cancel
		changes, stopChanges := h.a.Catalog.Changes()
		var ticks <-chan struct{}
		stopTicks := func() {}
		if h.a.Transfers != nil {
			ticks, stopTicks = h.a.Transfers.Ticks()
		}
		baseline := h.look(ctx)
		go func() {
			defer stopChanges()
			defer stopTicks()
			h.watch(runCtx, baseline, changes, ticks)
		}()
	}
	h.subs[ch] = struct{}{}
	return ch, func() {
		h.mu.Lock()
		defer h.mu.Unlock()
		if _, ok := h.subs[ch]; !ok {
			return
		}
		delete(h.subs, ch)
		if len(h.subs) == 0 {
			h.cancel()
		}
	}
}

func (h *hub) broadcast(ctx context.Context, evs []event) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if ctx.Err() != nil {
		return
	}
	for _, ev := range evs {
		for ch := range h.subs {
			select {
			case ch <- ev:
			default:
				close(ch)
				delete(h.subs, ch)
			}
		}
	}
	if len(h.subs) == 0 {
		h.cancel()
	}
}

// view is what one look at the catalog shows.
type view struct {
	// marks identify a badge without its percent, which progress events carry.
	marks     map[string]string
	badges    map[string]*badgeJSON
	downloads map[string]catalog.Download
	pausedAll bool
	speeds    map[string]int64
	// stalled is the stall state read from the database, which a tick cannot see change.
	stalled map[string]bool
	ok      bool
}

func (h *hub) look(ctx context.Context) view {
	v := view{marks: map[string]string{}, badges: map[string]*badgeJSON{}, downloads: map[string]catalog.Download{}, speeds: map[string]int64{}, stalled: map[string]bool{}}
	titles, err := h.a.Catalog.List(ctx)
	if err != nil {
		if ctx.Err() == nil {
			h.a.Log.Warn("the event stream could not read the library", "err", err)
		}
		return v
	}
	ds, err := h.a.Catalog.ActiveDownloads(ctx)
	if err != nil {
		if ctx.Err() == nil {
			h.a.Log.Warn("the event stream could not read the downloads", "err", err)
		}
		return v
	}
	if v.pausedAll, err = h.a.Catalog.PausedAll(ctx); err != nil {
		if ctx.Err() == nil {
			h.a.Log.Warn("the event stream could not read Pause all", "err", err)
		}
		return v
	}
	for _, t := range titles {
		b := badgeOf(t.Badge)
		v.badges[t.ID] = b
		v.marks[t.ID] = markOf(b)
	}
	now := h.a.Catalog.Now()
	for _, d := range ds {
		v.stalled[d.ID] = d.Stalled(now, v.pausedAll)
		v.downloads[d.ID] = d
	}
	h.overlay(&v)
	v.ok = true
	return v
}

// overlay replaces the bytes and rates the database holds, which lag, with
// the transfer manager's live ones.
func (h *hub) overlay(v *view) {
	for id, d := range v.downloads {
		v.downloads[id] = h.a.withLiveBytes(d)
		v.speeds[id] = h.a.rateOf(id, d.APIState(v.pausedAll))
	}
}

func markOf(b *badgeJSON) string {
	if b == nil {
		return ""
	}
	mark := b.State
	if b.Season != nil {
		mark += fmt.Sprint("/", *b.Season)
	}
	if b.MissingCount != nil {
		mark += fmt.Sprint("/", *b.MissingCount)
	}
	return mark
}

func (h *hub) watch(ctx context.Context, prev view, changes, ticks <-chan struct{}) {
	timer := time.NewTimer(time.Hour)
	defer timer.Stop()
	for {
		timer.Reset(h.untilCheck(prev))
		var next view
		select {
		case <-ctx.Done():
			return
		case <-changes:
			// A burst of writes (a scan, an adoption) is one look, not one each.
			select {
			case <-ctx.Done():
				return
			case <-time.After(changeSettle):
			}
			select {
			case <-changes:
			default:
			}
			next = h.look(ctx)
		case <-ticks:
			if next = h.moved(prev); !next.ok {
				next = h.look(ctx)
			}
		case <-timer.C:
			next = h.look(ctx)
		}
		if !next.ok {
			continue
		}
		if prev.ok {
			h.broadcast(ctx, diff(prev, next))
		}
		prev = next
	}
}

// moved is prev with the live bytes and rates of its downloads, taken
// without touching the database. It is not ok when a download that read
// as stalled has moved since, which only a look at the database can tell.
func (h *hub) moved(prev view) view {
	next := prev
	next.downloads = make(map[string]catalog.Download, len(prev.downloads))
	for id, d := range prev.downloads {
		next.downloads[id] = d
	}
	next.speeds = make(map[string]int64, len(prev.speeds))
	h.overlay(&next)
	for id, d := range next.downloads {
		if prev.stalled[id] && d.BytesDone != prev.downloads[id].BytesDone {
			return view{}
		}
	}
	return next
}

// untilCheck is how long until the clock alone changes what a look would
// show: the moment a moving download counts as stalled, or the next midnight
// UTC, when an episode airs.
func (h *hub) untilCheck(v view) time.Duration {
	now := h.a.Catalog.Now()
	at := catalog.NextBudgetDay(now)
	for id, d := range v.downloads {
		if d.State == catalog.StateDownloading && !d.Held(v.pausedAll) && !v.stalled[id] {
			at = earlier(at, d.UpdatedAt.Add(catalog.StallAfter))
		}
	}
	return max(at.Sub(now), 0) + 50*time.Millisecond
}

func earlier(a, b time.Time) time.Time {
	if b.Before(a) {
		return b
	}
	return a
}

// diff is the events that take a client from one view to the next: a
// title event for each badge that changed, appeared or went, one for each
// download that finished or failed (its title may look the same, but its
// history and the queue do not), and a progress event for each download
// that moved.
func diff(prev, next view) []event {
	var evs []event
	send := func(name string, v any) {
		b, _ := json.Marshal(v)
		evs = append(evs, event{name, b})
	}
	titled := map[string]bool{}
	title := func(id string) {
		if titled[id] {
			return
		}
		titled[id] = true
		send("title", map[string]any{"titleId": id, "badge": next.badges[id]})
	}
	for id, mark := range next.marks {
		if old, had := prev.marks[id]; !had || old != mark {
			title(id)
		}
	}
	for id := range prev.marks {
		if _, still := next.marks[id]; !still {
			title(id)
		}
	}
	for id, d := range prev.downloads {
		if _, still := next.downloads[id]; !still {
			title(d.TitleID)
		}
	}
	if prev.pausedAll != next.pausedAll {
		send("downloads", map[string]any{"paused": next.pausedAll})
	}
	for id, d := range next.downloads {
		old, had := prev.downloads[id]
		if had && old.State == d.State && old.BytesDone == d.BytesDone && old.BytesTotal == d.BytesTotal && old.CachePercent == d.CachePercent &&
			old.APIState(prev.pausedAll) == d.APIState(next.pausedAll) && prev.speeds[id] == next.speeds[id] {
			continue
		}
		p := map[string]any{
			"downloadId": d.ID, "titleId": d.TitleID, "state": d.APIState(next.pausedAll),
			"percent": d.Percent(), "bytesDone": d.BytesDone, "bytesTotal": d.BytesTotal, "bytesPerSecond": next.speeds[id],
		}
		if ep := episodeRef(d); ep != "" {
			p["episode"] = ep
		}
		send("progress", p)
	}
	return evs
}

func (a *api) events(w http.ResponseWriter, r *http.Request) {
	fl, ok := w.(http.Flusher)
	if !ok {
		fail(w, http.StatusInternalServerError, "streaming is not supported")
		return
	}
	ch, unsubscribe := a.hub.subscribe(r.Context())
	defer unsubscribe()

	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.WriteHeader(http.StatusOK)
	_, _ = fmt.Fprint(w, ": connected\n\n")
	fl.Flush()
	beat := time.NewTicker(keepAliveEvery)
	defer beat.Stop()
	for {
		select {
		case <-beat.C:
			_, _ = fmt.Fprint(w, ": keep-alive\n\n")
		case <-r.Context().Done():
			return
		case <-a.Stop:
			return
		case ev, open := <-ch:
			if !open {
				return
			}
			_, _ = fmt.Fprintf(w, "event: %s\ndata: %s\n\n", ev.name, ev.data)
		}
		fl.Flush()
	}
}
