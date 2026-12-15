package httpapi

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"

	"github.com/davepintodev/marquee/internal/catalog"
	"github.com/davepintodev/marquee/internal/metadata"
)

const maxBody = 1 << 16

func decode(r *http.Request, v any) error {
	dec := json.NewDecoder(http.MaxBytesReader(nil, r.Body, maxBody))
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		return err
	}
	if dec.More() {
		return errors.New("extra data after the JSON value")
	}
	return nil
}

// libraryOf returns, by id, those of found that are in the library.
func (a *api) libraryOf(r *http.Request, found []metadata.Summary, more ...string) (map[string]catalog.Title, error) {
	ids := more
	for _, m := range found {
		ids = append(ids, catalog.TitleID(m.Kind, m.TMDBID))
	}
	return a.Catalog.LookupBadges(r.Context(), ids)
}

func (a *api) rememberImages(r *http.Request, found []metadata.Summary) {
	a.rememberImagesCtx(r.Context(), found)
}

func (a *api) rememberImagesCtx(ctx context.Context, found []metadata.Summary) {
	var refs []catalog.ImageRef
	for _, m := range found {
		refs = append(refs, imageRefs(catalog.TitleID(m.Kind, m.TMDBID), m)...)
	}
	if err := a.Catalog.RememberImages(ctx, refs); err != nil {
		a.Log.Warn("could not remember image paths", "err", err)
	}
}

func (a *api) search(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query().Get("q")
	if q == "" {
		fail(w, http.StatusBadRequest, "send a search term in q")
		return
	}
	found, err := a.searches.get(r.Context(), q, func(ctx context.Context) ([]metadata.Summary, error) {
		found, err := a.TMDB.Search(ctx, q)
		if err == nil {
			a.rememberImagesCtx(ctx, found)
		}
		return found, err
	})
	if err != nil {
		a.upstream(w, r, err)
		return
	}
	library, err := a.libraryOf(r, found)
	if err != nil {
		a.internal(w, r, err)
		return
	}
	results := make([]summaryJSON, 0, len(found))
	for _, m := range found {
		results = append(results, fromTMDB(m, library))
	}
	writeJSON(w, http.StatusOK, map[string]any{"results": results})
}

// wall is the library first and TMDB's trending after it. Trending is a
// nicety: when TMDB is down the wall is the library alone, not an error.
func (a *api) wall(w http.ResponseWriter, r *http.Request) {
	titles, err := a.Catalog.List(r.Context())
	if err != nil {
		a.internal(w, r, err)
		return
	}
	type item struct {
		Source string      `json:"source"`
		Title  summaryJSON `json:"title"`
	}
	items := make([]item, 0, len(titles))
	in := map[string]bool{}
	for _, t := range titles {
		in[t.ID] = true
		items = append(items, item{"library", fromLibrary(t)})
	}
	trending, err := a.cachedList(r, listSpec{key: "trending", fresh: trendingFresh, fetch: a.TMDB.Trending})
	if err != nil {
		a.Log.Warn("the wall has no trending titles", "err", err)
	} else {
		for _, m := range trending {
			if id := catalog.TitleID(m.Kind, m.TMDBID); !in[id] {
				items = append(items, item{"trending", fromTMDB(m, nil)})
			}
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (a *api) listTitles(w http.ResponseWriter, r *http.Request) {
	ts, err := a.Catalog.List(r.Context())
	if err != nil {
		a.internal(w, r, err)
		return
	}
	out := make([]summaryJSON, 0, len(ts))
	for _, t := range ts {
		out = append(out, fromLibrary(t))
	}
	writeJSON(w, http.StatusOK, map[string]any{"titles": out})
}

func (a *api) getTitle(w http.ResponseWriter, r *http.Request) {
	t, err := a.Catalog.Get(r.Context(), r.PathValue("id"))
	if errors.Is(err, catalog.ErrNotFound) {
		fail(w, http.StatusNotFound, "no such title in the library")
		return
	}
	if err != nil {
		a.internal(w, r, err)
		return
	}
	a.writeTitle(w, r, http.StatusOK, t)
}

// writeTitle answers with a title and its history.
func (a *api) writeTitle(w http.ResponseWriter, r *http.Request, status int, t catalog.Title) {
	history, err := a.history(r.Context(), t.ID)
	if err != nil {
		a.internal(w, r, err)
		return
	}
	files, err := a.Catalog.MediaFiles(r.Context(), t.ID)
	if err != nil {
		a.internal(w, r, err)
		return
	}
	_, chosen := a.profileFor(t)
	out := titleOf(t, chosen, history, files)
	writeJSON(w, status, out)
}

func (a *api) addTitle(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Kind    string          `json:"kind"`
		TMDBID  int             `json:"tmdbId"`
		Profile json.RawMessage `json:"profile"`
		Monitor json.RawMessage `json:"monitor"`
	}
	if err := decode(r, &req); err != nil {
		fail(w, http.StatusBadRequest, "send kind (movie or series), tmdbId and optionally profile and monitor")
		return
	}
	if (req.Kind != "movie" && req.Kind != "series") || req.TMDBID < 1 {
		fail(w, http.StatusBadRequest, "kind must be movie or series and tmdbId a TMDB id")
		return
	}
	profile := ""
	if req.Profile != nil && !bytes.Equal(bytes.TrimSpace(req.Profile), []byte("null")) {
		if err := json.Unmarshal(req.Profile, &profile); err != nil || !a.knownProfile(profile) {
			fail(w, http.StatusBadRequest, "profile must be the name of a profile from GET /api/profiles")
			return
		}
	}
	monitor := ""
	if req.Monitor != nil {
		// null and "" are not choices: only leaving the field out means all.
		if err := json.Unmarshal(req.Monitor, &monitor); err != nil || monitor == "" || !catalog.ValidMonitor(monitor) {
			fail(w, http.StatusBadRequest, "monitor must be all, future, first_season, latest_season or none")
			return
		}
	}
	id := catalog.TitleID(req.Kind, req.TMDBID)

	defer a.adds.Lock(id)()
	if t, err := a.Catalog.Get(r.Context(), id); err == nil {
		a.writeTitle(w, r, http.StatusOK, t)
		return
	} else if !errors.Is(err, catalog.ErrNotFound) {
		a.internal(w, r, err)
		return
	}

	// Everything is fetched before the transaction opens, so a TMDB failure
	// half way leaves nothing behind.
	d, err := a.TMDB.Details(r.Context(), req.Kind, req.TMDBID)
	if err != nil {
		a.upstream(w, r, err)
		return
	}
	n := catalog.NewTitleFromTMDB(d)
	n.Profile, n.Monitor = profile, monitor
	if profile != "" {
		defer a.holdProfiles()()
		if !a.knownProfile(profile) {
			fail(w, http.StatusBadRequest, "profile must be the name of a profile from GET /api/profiles")
			return
		}
	}
	t, created, err := a.Catalog.Add(r.Context(), n)
	if err != nil {
		a.internal(w, r, err)
		return
	}
	status := http.StatusOK
	if created {
		status = http.StatusCreated
	}
	a.writeTitle(w, r, status, t)
}

// ensureTitle adds and monitors a title that is not in the library yet,
// as picking one of its releases does.
func (a *api) ensureTitle(r *http.Request, id, kind string, tmdbID int) error {
	defer a.adds.Lock(id)()
	if _, err := a.Catalog.Get(r.Context(), id); err == nil {
		return nil
	} else if !errors.Is(err, catalog.ErrNotFound) {
		return err
	}
	d, err := a.recentDetails(r.Context(), kind, tmdbID)
	if err != nil {
		return err
	}
	_, _, err = a.Catalog.Add(r.Context(), catalog.NewTitleFromTMDB(d))
	return err
}

func (a *api) updateTitle(w http.ResponseWriter, r *http.Request) {
	var raw map[string]json.RawMessage
	if err := decode(r, &raw); err != nil || len(raw) == 0 {
		fail(w, http.StatusBadRequest, "send monitored, profile or both")
		return
	}
	var p catalog.Patch
	held := false
	for k, v := range raw {
		switch k {
		case "monitored":
			var b bool
			if err := json.Unmarshal(v, &b); err != nil {
				fail(w, http.StatusBadRequest, "monitored must be true or false")
				return
			}
			p.Monitored = &b
		case "profile":
			name := ""
			if !bytes.Equal(bytes.TrimSpace(v), []byte("null")) {
				if !held {
					held = true
					defer a.holdProfiles()()
				}
				if err := json.Unmarshal(v, &name); err != nil || !a.knownProfile(name) {
					fail(w, http.StatusBadRequest, "profile must be the name of a profile from GET /api/profiles, or null")
					return
				}
			}
			p.Profile = &name
		default:
			fail(w, http.StatusBadRequest, "send monitored, profile or both")
			return
		}
	}
	t, err := a.Catalog.Update(r.Context(), r.PathValue("id"), p)
	a.titleReply(w, r, t, err)
}

func (a *api) updateEpisode(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Monitored *bool `json:"monitored"`
	}
	if err := decode(r, &req); err != nil || req.Monitored == nil {
		fail(w, http.StatusBadRequest, "send monitored")
		return
	}
	var season, number int
	if m := episodeIDRe.FindStringSubmatch(r.PathValue("episodeId")); m != nil {
		season, number = atoi(m[1]), atoi(m[2])
	} else {
		fail(w, http.StatusNotFound, "no such episode")
		return
	}
	t, err := a.Catalog.SetEpisodeMonitored(r.Context(), r.PathValue("id"), season, number, *req.Monitored)
	a.titleReply(w, r, t, err)
}

func (a *api) updateSeason(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Monitored *bool `json:"monitored"`
	}
	if err := decode(r, &req); err != nil || req.Monitored == nil {
		fail(w, http.StatusBadRequest, "send monitored")
		return
	}
	season, err := strconv.Atoi(r.PathValue("number"))
	if err != nil || season < 0 {
		fail(w, http.StatusNotFound, "no such season")
		return
	}
	t, err := a.Catalog.SetSeasonMonitored(r.Context(), r.PathValue("id"), season, *req.Monitored)
	a.titleReply(w, r, t, err)
}

func (a *api) titleReply(w http.ResponseWriter, r *http.Request, t catalog.Title, err error) {
	switch {
	case errors.Is(err, catalog.ErrNotFound):
		fail(w, http.StatusNotFound, "no such title or episode in the library")
	case err != nil:
		a.internal(w, r, err)
	default:
		a.writeTitle(w, r, http.StatusOK, t)
	}
}

// removeTitle forgets a title and its cached images. With deleteFiles=true
// it first deletes the title's files from the library; without, no file on
// disk is touched.
func (a *api) removeTitle(w http.ResponseWriter, r *http.Request) {
	deleteFiles := false
	switch r.URL.Query().Get("deleteFiles") {
	case "", "false":
	case "true":
		deleteFiles = true
	default:
		fail(w, http.StatusBadRequest, "deleteFiles must be true or false")
		return
	}
	id := r.PathValue("id")
	if deleteFiles && !a.deleteTitleFiles(w, r, id) {
		return
	}
	refs, err := a.Catalog.Remove(r.Context(), id)
	if errors.Is(err, catalog.ErrNotFound) {
		fail(w, http.StatusNotFound, "no such title in the library")
		return
	}
	if err != nil {
		a.internal(w, r, err)
		return
	}
	for _, ref := range refs {
		if ref.Path != "" {
			a.Images.Forget(ref.Path, metadata.ImageSizes(ref.Kind)...)
		}
	}
	if deleteFiles {
		a.refreshLibrary(r.Context())
	}
	w.WriteHeader(http.StatusNoContent)
}

// searchNow asks the scheduler to search a movie, a series' monitored
// missing episodes or one episode at once; the search itself happens in the
// scheduler, within its rate limit.
func (a *api) searchNow(w http.ResponseWriter, r *http.Request) {
	var ep *catalog.EpisodeRef
	if raw := r.PathValue("episodeId"); raw != "" {
		m := episodeIDRe.FindStringSubmatch(raw)
		if m == nil {
			fail(w, http.StatusNotFound, "no such episode")
			return
		}
		ep = &catalog.EpisodeRef{Season: atoi(m[1]), Number: atoi(m[2])}
	}
	id := r.PathValue("id")
	if err := a.Catalog.RequestSearch(r.Context(), id, ep); err != nil {
		a.titleReply(w, r, catalog.Title{}, err)
		return
	}
	if a.Wake != nil {
		a.Wake()
	}
	t, err := a.Catalog.Get(r.Context(), id)
	a.titleReply(w, r, t, err)
}
