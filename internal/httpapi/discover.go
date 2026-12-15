package httpapi

import (
	"context"
	"errors"
	"math"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"sync"
	"time"

	"github.com/davepintodev/marquee/internal/metadata"
)

const discoverFresh = 6 * time.Hour

// TMDB numbers its movie and series genres apart and merges some for series
// ("Action & Adventure", "Sci-Fi & Fantasy", "War & Politics"); 0 is a genre
// series do not have.
var discoverGenres = map[string]struct{ movie, series int }{
	"action":          {28, 10759},
	"adventure":       {12, 10759},
	"animation":       {16, 16},
	"comedy":          {35, 35},
	"crime":           {80, 80},
	"documentary":     {99, 99},
	"drama":           {18, 18},
	"family":          {10751, 10751},
	"fantasy":         {14, 10765},
	"history":         {36, 0},
	"horror":          {27, 0},
	"music":           {10402, 0},
	"mystery":         {9648, 9648},
	"romance":         {10749, 0},
	"science_fiction": {878, 10765},
	"thriller":        {53, 0},
	"war":             {10752, 10768},
	"western":         {37, 37},
}

// A score from a handful of votes says little, so a minimum score also asks
// for this many votes.
const (
	scoredMovieVotes  = 100
	scoredSeriesVotes = 50
)

var languageRe = regexp.MustCompile(`^[a-z]{2}$`)

// A movie is out to stream once it has a digital, physical or TV release
// anywhere (release groups rip whichever comes first), or once its first
// release is this old: TMDB often lists no such release for older films.
const (
	streamAge   = 1 // year
	streamFresh = 24 * time.Hour
	// streamLookups is how many movies' releases are asked of TMDB at once.
	streamLookups = 6
)

type discoverQuery struct {
	kind string
	tmdb url.Values
	page int
	// upcoming keeps the movies not out to stream, and otherwise the ones out.
	upcoming bool
	today    string
	// before is the first release day that makes a movie out without asking.
	before string
	// none is set when the filters leave no day to come out on, so nothing
	// can match and TMDB is not asked.
	none bool
}

func (a *api) parseDiscover(in url.Values) (discoverQuery, string) {
	q := discoverQuery{kind: "movie", page: 1, tmdb: url.Values{
		"include_adult": {"false"}, "sort_by": {"popularity.desc"},
	}}
	if k := in.Get("kind"); k != "" {
		if k != "movie" && k != "series" {
			return q, "kind is movie or series"
		}
		q.kind = k
	}
	series := q.kind == "series"
	dateField := "primary_release_date"
	if series {
		dateField = "first_air_date"
	}

	if g := in.Get("genre"); g != "" {
		ids, ok := discoverGenres[g]
		if !ok {
			return q, "no such genre: " + g
		}
		id := ids.movie
		if series {
			id = ids.series
		}
		if id == 0 {
			return q, "series have no genre " + g
		}
		q.tmdb.Set("with_genres", strconv.Itoa(id))
	}
	// The first release's window, as dates that sort as text; empty is open.
	var from, to string
	if d := in.Get("decade"); d != "" {
		n, err := strconv.Atoi(d)
		if err != nil || n < 1900 || n > 2090 || n%10 != 0 {
			return q, "decade is a year ending in 0, from 1900 to 2090"
		}
		from, to = strconv.Itoa(n)+"-01-01", strconv.Itoa(n+9)+"-12-31"
	}
	now := a.Now().UTC()
	q.today = now.Format(time.DateOnly)
	q.before = now.AddDate(-streamAge, 0, 0).Format(time.DateOnly)
	switch in.Get("release") {
	case "", "out":
		to = earliest(to, q.today)
	case "upcoming":
		q.upcoming = true
		// A series is still to come until its first episode airs; a recent movie can be in cinemas and not out yet.
		ahead := now.AddDate(0, 0, 1).Format(time.DateOnly)
		if !series {
			ahead = q.before
		}
		from = max(from, ahead)
	default:
		return q, "release is out or upcoming"
	}
	if from != "" {
		q.tmdb.Set(dateField+".gte", from)
	}
	if to != "" {
		q.tmdb.Set(dateField+".lte", to)
	}
	q.none = from != "" && to != "" && from > to
	if m := in.Get("maxRuntime"); m != "" {
		n, err := strconv.Atoi(m)
		if err != nil || n < 1 || n > 600 {
			return q, "maxRuntime is minutes, from 1 to 600"
		}
		// TMDB counts an unknown runtime as 0, which is not short.
		q.tmdb.Set("with_runtime.gte", "1")
		q.tmdb.Set("with_runtime.lte", strconv.Itoa(n))
	}
	if s := in.Get("minScore"); s != "" {
		f, err := strconv.ParseFloat(s, 64)
		if err != nil || math.IsNaN(f) || f < 0 || f > 10 {
			return q, "minScore is a number from 0 to 10"
		}
		votes := scoredMovieVotes
		if series {
			votes = scoredSeriesVotes
		}
		q.tmdb.Set("vote_average.gte", strconv.FormatFloat(f, 'f', -1, 64))
		q.tmdb.Set("vote_count.gte", strconv.Itoa(votes))
	}
	if l := in.Get("language"); l != "" {
		if !languageRe.MatchString(l) {
			return q, "language is a two-letter ISO 639-1 code"
		}
		q.tmdb.Set("with_original_language", l)
	}
	if p := in.Get("page"); p != "" {
		n, err := strconv.Atoi(p)
		if err != nil || n < 1 || n > 500 {
			return q, "page is from 1 to 500"
		}
		q.page = n
	}
	return q, ""
}

func (a *api) discover(w http.ResponseWriter, r *http.Request) {
	q, bad := a.parseDiscover(r.URL.Query())
	if bad != "" {
		fail(w, http.StatusBadRequest, bad)
		return
	}
	library, err := a.Catalog.Entries(r.Context())
	if err != nil {
		a.internal(w, r, err)
		return
	}
	excluded, err := a.Catalog.HiddenTitles(r.Context())
	if err != nil {
		a.internal(w, r, err)
		return
	}
	for _, t := range library {
		excluded[t.ID] = true
	}

	if q.none {
		writeJSON(w, http.StatusOK, map[string]any{"results": []summaryJSON{}, "page": q.page, "totalPages": 0})
		return
	}

	key := "discover/" + q.kind + "?" + q.tmdb.Encode() + "&page=" + strconv.Itoa(q.page)
	got, err := cached(a, r, key, discoverFresh, func(ctx context.Context) (metadata.DiscoverPage, error) {
		p, err := a.TMDB.DiscoverAt(ctx, q.kind, q.tmdb, q.page)
		if err == nil && q.kind == "movie" {
			p.Items, err = a.splitByStream(r, q, p.Items)
		}
		if err == nil {
			a.rememberImages(r.Context(), p.Items)
		}
		return p, err
	})
	if err != nil {
		a.upstream(w, r, err)
		return
	}

	results := make([]summaryJSON, 0, len(got.Items))
	for _, m := range interleave([][]metadata.Summary{got.Items}, excluded) {
		results = append(results, fromTMDB(m, nil))
	}
	writeJSON(w, http.StatusOK, map[string]any{"results": results, "page": q.page, "totalPages": got.TotalPages})
}

func earliest(a, b string) string {
	if a == "" || b < a {
		return b
	}
	return a
}

// splitByStream keeps the movies on the side of out to stream the query asks
// for. TMDB's discover cannot ask for a movie without a kind of release, so
// each recent movie's releases are asked one by one and kept for a day.
func (a *api) splitByStream(r *http.Request, q discoverQuery, items []metadata.Summary) ([]metadata.Summary, error) {
	out := make([]bool, len(items))
	errs := make([]error, len(items))
	slots := make(chan struct{}, streamLookups)
	var wg sync.WaitGroup
	for i, m := range items {
		if m.Date != "" && m.Date < q.before {
			out[i] = true
			continue
		}
		wg.Add(1)
		go func() {
			defer wg.Done()
			slots <- struct{}{}
			defer func() { <-slots }()
			day, err := cached(a, r, "stream/movie/"+strconv.Itoa(m.TMDBID), streamFresh, func(ctx context.Context) (string, error) {
				return a.TMDB.StreamDate(ctx, m.TMDBID)
			})
			out[i], errs[i] = day != "" && day <= q.today, err
		}()
	}
	wg.Wait()
	if err := errors.Join(errs...); err != nil {
		return nil, err
	}
	kept := []metadata.Summary{}
	for i, m := range items {
		if out[i] != q.upcoming {
			kept = append(kept, m)
		}
	}
	return kept, nil
}
