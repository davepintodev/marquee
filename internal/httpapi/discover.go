package httpapi

import (
	"context"
	"math"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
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

type discoverQuery struct {
	kind string
	tmdb url.Values
	page int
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
	if d := in.Get("decade"); d != "" {
		n, err := strconv.Atoi(d)
		if err != nil || n < 1900 || n > 2090 || n%10 != 0 {
			return q, "decade is a year ending in 0, from 1900 to 2090"
		}
		q.tmdb.Set(dateField+".gte", strconv.Itoa(n)+"-01-01")
		q.tmdb.Set(dateField+".lte", strconv.Itoa(n+9)+"-12-31")
	}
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
	if s := in.Get("streaming"); s != "" {
		on, err := strconv.ParseBool(s)
		if err != nil {
			return q, "streaming is true or false"
		}
		if on && !series {
			q.tmdb.Set("with_release_type", digitalRelease)
			q.tmdb.Set("region", releaseRegion)
			q.tmdb.Set("release_date.lte", a.Now().UTC().Format(time.DateOnly))
		}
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
	library, err := a.Catalog.List(r.Context())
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

	key := "discover/" + q.kind + "?" + q.tmdb.Encode() + "&page=" + strconv.Itoa(q.page)
	got, err := cached(a, r, key, discoverFresh, func(ctx context.Context) (metadata.DiscoverPage, error) {
		p, err := a.TMDB.DiscoverAt(ctx, q.kind, q.tmdb, q.page)
		if err == nil {
			a.rememberImages(r, p.Items)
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
