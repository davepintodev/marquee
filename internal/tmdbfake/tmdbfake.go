// Package tmdbfake is a stand-in for TMDB's v3 API and its image host, for
// tests that must never reach the real network. It counts the requests it
// sees and can be told to fail, rate-limit or hang on a path.
package tmdbfake

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Key is the API key the fake accepts.
const Key = "tmdb-test-key"

type Episode struct {
	Number  int
	Name    string
	AirDate string // empty: announced without a date, which TMDB reports as null
}

type Season struct {
	Number   int
	Episodes []Episode
}

// Person is one cast member of a title; an empty Profile means TMDB has no photo.
type Person struct {
	ID        int
	Name      string
	Character string
	Profile   string
}

// PersonCredit is one title a person is cast in; the title itself must be added to the fake.
type PersonCredit struct {
	Kind      string
	ID        int
	Character string
	Genres    []int
	// Episodes is the series episode count TMDB gives; 0 leaves it out.
	Episodes int
}

// PersonDetails is what /person/{id} answers; empty strings are TMDB's nulls.
type PersonDetails struct {
	ID                                                              int
	Name, Biography, Profile, Department, Birthday, Deathday, Place string
	Credits                                                         []PersonCredit
}

// Video is one entry of a title's /videos list.
type Video struct {
	Key, Site, Type string
	Official        bool
}

type Title struct {
	Kind     string // "movie" or "series"
	ID       int
	Name     string
	Date     string // release or first air date, YYYY-MM-DD
	Overview string
	Poster   string // TMDB file path such as /abc.jpg; empty for none
	Backdrop string
	IMDb     string
	TVDB     int
	Seasons  []Season
	Cast     []Person

	Genres []string
	// Runtime is minutes: a movie's, or an episode's for a series.
	Runtime int
	Status  string
	// Language is TMDB's two-letter code and LanguageName its English name.
	Language, LanguageName string
	Score                  float64
	Votes                  int
	// Similar lists the ids of titles of the same kind that TMDB's similar
	// list holds, which marquee does not read (it reads Recommended).
	Similar []int
	// Recommended lists the ids of titles of the same kind that
	// /recommendations answers for this one.
	Recommended []int
	// OriginalName is the title in its original language; empty is Name.
	OriginalName string
	// AltTitles are the alternative titles TMDB lists, repeats and all.
	AltTitles []string
	// Digital lists the dates (YYYY-MM-DD) of the digital releases (type 4) a movie has, one per country, and Theatrical those of type 3.
	Digital, Theatrical []string
	Videos              []Video
}

// Step scripts one answer: a status, an optional Retry-After, a hang that
// holds the request until the fake closes, or, for an image, 200 headers
// and a first few bytes followed by a stall.
type Step struct {
	Status     int
	RetryAfter string
	Hang       bool
	StallBody  bool
	// Delay holds the answer back; with no Status it then answers as normal.
	Delay time.Duration
}

type discoverList struct {
	kind   string
	query  url.Values
	titles []int
	pages  int
}

type rule struct {
	prefix  string
	steps   []Step
	forever bool
}

type Fake struct {
	srv *httptest.Server

	mu         sync.Mutex
	titles     []Title
	people     []PersonDetails
	trending   []int
	discovers  []discoverList
	rules      []*rule
	hits       map[string]int
	appends    map[string]int
	imageDelay time.Duration
	release    chan struct{}

	slowPrefix       string
	slowDelay        time.Duration
	slowNow, slowTop int
}

func New() *Fake {
	f := &Fake{hits: map[string]int{}, appends: map[string]int{}, release: make(chan struct{})}
	f.srv = httptest.NewServer(http.HandlerFunc(f.serve))
	return f
}

func (f *Fake) Close() {
	f.mu.Lock()
	select {
	case <-f.release:
	default:
		close(f.release)
	}
	f.mu.Unlock()
	f.srv.Close()
}

func (f *Fake) APIBase() string   { return f.srv.URL + "/3" }
func (f *Fake) ImageBase() string { return f.srv.URL + "/t/p" }

func (f *Fake) Add(t Title) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.titles = append(f.titles, t)
}

// Replace swaps the title with the same kind and id for t, as TMDB does
// when it lists a new episode, and adds it when it is not there yet.
func (f *Fake) Replace(t Title) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for i, old := range f.titles {
		if old.Kind == t.Kind && old.ID == t.ID {
			f.titles[i] = t
			return
		}
	}
	f.titles = append(f.titles, t)
}

// AddPerson adds or replaces a person.
func (f *Fake) AddPerson(p PersonDetails) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.people = slices.DeleteFunc(f.people, func(o PersonDetails) bool { return o.ID == p.ID })
	f.people = append(f.people, p)
}

// SetTrending lists the TMDB ids, in order, that trending returns.
func (f *Fake) SetTrending(ids ...int) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.trending = ids
}

// SetDiscover lists the TMDB ids, in order, that /discover/{movie,tv} answers
// for kind ("movie" or "series") when the request carries every parameter of
// query (an encoded fragment such as "with_release_type=4"). The first list
// whose parameters all match answers; no match is an empty page.
func (f *Fake) SetDiscover(kind, query string, ids ...int) {
	f.SetDiscoverPages(kind, query, 1, ids...)
}

// SetDiscoverPages is SetDiscover for a list that says it has pages pages.
func (f *Fake) SetDiscoverPages(kind, query string, pages int, ids ...int) {
	q, err := url.ParseQuery(query)
	if err != nil {
		panic(err)
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	f.discovers = append(f.discovers, discoverList{kind: kind, query: q, titles: ids, pages: pages})
}

// Script answers the next requests whose path starts with prefix with steps,
// then goes back to normal.
func (f *Fake) Script(prefix string, steps ...Step) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.rules = append(f.rules, &rule{prefix: prefix, steps: steps})
}

// Down answers every request whose path starts with prefix with status until Heal.
func (f *Fake) Down(prefix string, status int) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.rules = append(f.rules, &rule{prefix: prefix, steps: []Step{{Status: status}}, forever: true})
}

func (f *Fake) Heal() {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.rules = nil
}

// Slow holds every request whose path starts with prefix for d before
// answering it as normal, as a distant TMDB would; PeakSlow then says how
// many of them were held at once.
func (f *Fake) Slow(prefix string, d time.Duration) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.slowPrefix, f.slowDelay, f.slowTop = prefix, d, 0
}

// PeakSlow is the most requests Slow held at the same moment.
func (f *Fake) PeakSlow() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.slowTop
}

func (f *Fake) SetImageDelay(d time.Duration) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.imageDelay = d
}

// Hits counts the requests seen so far whose path starts with prefix, for
// example "/3/search" or "/t/p/".
func (f *Fake) Hits(prefix string) int {
	f.mu.Lock()
	defer f.mu.Unlock()
	n := 0
	for p, c := range f.hits {
		if strings.HasPrefix(p, prefix) {
			n += c
		}
	}
	return n
}

// Appended counts the requests for exactly path that appended extra, such
// as "external_ids", which only a details read asks for.
func (f *Fake) Appended(path, extra string) int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.appends[path+"+"+extra]
}

// ImageBytes is what the fake serves for a poster or backdrop path.
func ImageBytes(path string) []byte {
	return append(append([]byte{0xff, 0xd8, 0xff, 0xe0}, path...), 0xff, 0xd9)
}

func (f *Fake) serve(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	f.hits[r.URL.Path]++
	for _, extra := range strings.Split(r.URL.Query().Get("append_to_response"), ",") {
		f.appends[r.URL.Path+"+"+extra]++
	}
	var step *Step
	for _, ru := range f.rules {
		if strings.HasPrefix(r.URL.Path, ru.prefix) && len(ru.steps) > 0 {
			s := ru.steps[0]
			if !ru.forever {
				ru.steps = ru.steps[1:]
			}
			step = &s
			break
		}
	}
	delay := f.imageDelay
	release := f.release
	slow := f.slowDelay > 0 && strings.HasPrefix(r.URL.Path, f.slowPrefix)
	if slow {
		f.slowNow++
		f.slowTop = max(f.slowTop, f.slowNow)
	}
	slowFor := f.slowDelay
	f.mu.Unlock()

	if slow {
		select {
		case <-time.After(slowFor):
		case <-r.Context().Done():
		}
		f.mu.Lock()
		f.slowNow--
		f.mu.Unlock()
		if r.Context().Err() != nil {
			return
		}
	}

	if step != nil && step.Delay > 0 {
		select {
		case <-time.After(step.Delay):
		case <-r.Context().Done():
			return
		}
		if step.Status == 0 && !step.Hang && !step.StallBody {
			step = nil
		}
	}
	if step != nil {
		if step.Hang {
			select {
			case <-release:
			case <-r.Context().Done():
			}
			return
		}
		if step.StallBody {
			w.Header().Set("Content-Type", "image/jpeg")
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte{0xff, 0xd8})
			w.(http.Flusher).Flush()
			select {
			case <-release:
			case <-r.Context().Done():
			}
			return
		}
		if step.RetryAfter != "" {
			w.Header().Set("Retry-After", step.RetryAfter)
		}
		http.Error(w, "scripted", step.Status)
		return
	}

	if rest, ok := strings.CutPrefix(r.URL.Path, "/t/p/"); ok {
		time.Sleep(delay)
		_, path, _ := strings.Cut(rest, "/")
		w.Header().Set("Content-Type", "image/jpeg")
		_, _ = w.Write(ImageBytes("/" + path))
		return
	}

	if r.URL.Query().Get("api_key") != Key {
		writeJSON(w, http.StatusUnauthorized, map[string]any{"status_message": "Invalid API key"})
		return
	}
	f.api(w, r)
}

func (f *Fake) api(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	parts := strings.Split(strings.Trim(strings.TrimPrefix(r.URL.Path, "/3"), "/"), "/")
	switch {
	case len(parts) == 1 && parts[0] == "configuration":
		writeJSON(w, 200, map[string]any{"images": map[string]any{"secure_base_url": f.srv.URL + "/t/p/"}})
	case len(parts) == 2 && parts[0] == "search" && parts[1] == "multi":
		q := strings.ToLower(r.URL.Query().Get("query"))
		var out []map[string]any
		for _, t := range f.titles {
			if strings.Contains(strings.ToLower(t.Name), q) {
				out = append(out, f.summary(t, true))
			}
		}
		writeJSON(w, 200, map[string]any{"results": append(out, map[string]any{"id": 1, "media_type": "person", "name": q})})
	case len(parts) == 3 && parts[0] == "trending":
		var out []map[string]any
		for _, id := range f.trending {
			for _, t := range f.titles {
				if t.ID == id {
					out = append(out, f.summary(t, true))
				}
			}
		}
		writeJSON(w, 200, map[string]any{"results": out})
	case len(parts) == 2 && parts[0] == "discover" && (parts[1] == "movie" || parts[1] == "tv"):
		kind := map[string]string{"movie": "movie", "tv": "series"}[parts[1]]
		var out []map[string]any
		pages := 0
		for _, d := range f.discovers {
			if d.kind != kind || !d.matches(r.URL.Query()) {
				continue
			}
			for _, id := range d.titles {
				if t, ok := f.find(parts[1], strconv.Itoa(id)); ok {
					out = append(out, f.summary(t, false))
				}
			}
			pages = d.pages
			break
		}
		page := 1
		if p, err := strconv.Atoi(r.URL.Query().Get("page")); err == nil {
			page = p
		}
		writeJSON(w, 200, map[string]any{"page": page, "results": nonNil(out), "total_pages": pages})
	case len(parts) == 3 && parts[0] == "movie" && parts[2] == "release_dates":
		t, ok := f.find(parts[0], parts[1])
		if !ok {
			writeJSON(w, 404, map[string]any{"status_message": "not found"})
			return
		}
		writeJSON(w, 200, map[string]any{"id": t.ID, "results": releaseDates(t)})
	case len(parts) == 3 && (parts[0] == "movie" || parts[0] == "tv") && parts[2] == "recommendations":
		t, ok := f.find(parts[0], parts[1])
		if !ok {
			writeJSON(w, 404, map[string]any{"status_message": "not found"})
			return
		}
		var out []map[string]any
		for _, id := range t.Recommended {
			if o, ok := f.find(parts[0], strconv.Itoa(id)); ok {
				out = append(out, f.summary(o, false))
			}
		}
		writeJSON(w, 200, map[string]any{"page": 1, "results": nonNil(out)})
	case len(parts) == 2 && (parts[0] == "movie" || parts[0] == "tv"):
		t, ok := f.find(parts[0], parts[1])
		if !ok {
			writeJSON(w, 404, map[string]any{"status_message": "not found"})
			return
		}
		s := f.summary(t, false)
		ext := map[string]any{"imdb_id": nilIfEmpty(t.IMDb)}
		if t.Kind == "series" {
			ext["tvdb_id"] = t.TVDB
			var seasons []map[string]any
			for _, se := range t.Seasons {
				seasons = append(seasons, map[string]any{"season_number": se.Number})
			}
			s["seasons"] = seasons
		}
		extras := strings.Split(r.URL.Query().Get("append_to_response"), ",")
		if slices.Contains(extras, "external_ids") {
			s["external_ids"] = ext
		}
		if slices.Contains(extras, "credits") {
			cast := []map[string]any{}
			for _, p := range t.Cast {
				cast = append(cast, map[string]any{"id": p.ID, "name": p.Name, "character": p.Character, "profile_path": nilIfEmpty(p.Profile)})
			}
			s["credits"] = map[string]any{"cast": cast}
		}
		if slices.Contains(extras, "similar") {
			s["similar"] = f.summaries(parts[0], t.Similar)
		}
		if slices.Contains(extras, "recommendations") {
			s["recommendations"] = f.summaries(parts[0], t.Recommended)
		}
		if slices.Contains(extras, "release_dates") && t.Kind == "movie" {
			s["release_dates"] = map[string]any{"results": releaseDates(t)}
		}
		if slices.Contains(extras, "videos") {
			videos := []map[string]any{}
			for _, v := range t.Videos {
				videos = append(videos, map[string]any{"key": v.Key, "site": v.Site, "type": v.Type, "official": v.Official})
			}
			s["videos"] = map[string]any{"results": videos}
		}
		if slices.Contains(extras, "alternative_titles") {
			alts := []map[string]any{}
			for _, a := range t.AltTitles {
				alts = append(alts, map[string]any{"iso_3166_1": "US", "title": a, "type": ""})
			}
			// TMDB names the list differently for each kind.
			if t.Kind == "movie" {
				s["alternative_titles"] = map[string]any{"titles": alts}
			} else {
				s["alternative_titles"] = map[string]any{"results": alts}
			}
		}
		f.describe(s, t)
		writeJSON(w, 200, s)
	case len(parts) == 2 && parts[0] == "person":
		f.person(w, r, parts[1])
	case len(parts) == 4 && parts[0] == "tv" && parts[2] == "season":
		t, ok := f.find("tv", parts[1])
		n, _ := strconv.Atoi(parts[3])
		if ok {
			for _, se := range t.Seasons {
				if se.Number == n {
					var eps []map[string]any
					for _, e := range se.Episodes {
						eps = append(eps, map[string]any{"episode_number": e.Number, "name": e.Name, "air_date": nilIfEmpty(e.AirDate)})
					}
					writeJSON(w, 200, map[string]any{"season_number": n, "episodes": eps})
					return
				}
			}
		}
		writeJSON(w, 404, map[string]any{"status_message": "not found"})
	default:
		writeJSON(w, 404, map[string]any{"status_message": "no such route"})
	}
}

func (f *Fake) person(w http.ResponseWriter, r *http.Request, id string) {
	n, _ := strconv.Atoi(id)
	i := slices.IndexFunc(f.people, func(p PersonDetails) bool { return p.ID == n })
	if i < 0 {
		writeJSON(w, 404, map[string]any{"status_message": "not found"})
		return
	}
	p := f.people[i]
	out := map[string]any{
		"id": p.ID, "name": p.Name, "biography": p.Biography, "profile_path": nilIfEmpty(p.Profile),
		"known_for_department": p.Department, "birthday": nilIfEmpty(p.Birthday), "deathday": nilIfEmpty(p.Deathday),
		"place_of_birth": nilIfEmpty(p.Place),
	}
	if slices.Contains(strings.Split(r.URL.Query().Get("append_to_response"), ","), "combined_credits") {
		cast := []map[string]any{}
		for _, c := range p.Credits {
			path := map[string]string{"movie": "movie", "series": "tv"}[c.Kind]
			t, ok := f.find(path, strconv.Itoa(c.ID))
			if !ok {
				continue
			}
			m := f.summary(t, true)
			m["character"], m["vote_average"], m["vote_count"] = c.Character, t.Score, t.Votes
			m["genre_ids"] = append([]int{}, c.Genres...)
			if c.Episodes > 0 {
				m["episode_count"] = c.Episodes
			}
			cast = append(cast, m)
		}
		out["combined_credits"] = map[string]any{"cast": cast, "crew": []any{}}
	}
	writeJSON(w, 200, out)
}

func (d discoverList) matches(q url.Values) bool {
	for k, want := range d.query {
		if !slices.Equal(q[k], want) {
			return false
		}
	}
	return true
}

func nonNil(l []map[string]any) []map[string]any {
	if l == nil {
		return []map[string]any{}
	}
	return l
}

func (f *Fake) find(path, id string) (Title, bool) {
	kind := map[string]string{"movie": "movie", "tv": "series"}[path]
	n, _ := strconv.Atoi(id)
	for _, t := range f.titles {
		if t.Kind == kind && t.ID == n {
			return t, true
		}
	}
	return Title{}, false
}

func (f *Fake) summary(t Title, withType bool) map[string]any {
	m := map[string]any{"id": t.ID, "overview": t.Overview, "poster_path": nilIfEmpty(t.Poster), "backdrop_path": nilIfEmpty(t.Backdrop)}
	if t.Kind == "movie" {
		m["title"], m["release_date"] = t.Name, t.Date
		if withType {
			m["media_type"] = "movie"
		}
	} else {
		m["name"], m["first_air_date"] = t.Name, t.Date
		if withType {
			m["media_type"] = "tv"
		}
	}
	return m
}

// describe adds the facts the details screen reads, in the shapes TMDB uses for each kind.
func (f *Fake) describe(m map[string]any, t Title) {
	genres := []map[string]any{}
	for i, g := range t.Genres {
		genres = append(genres, map[string]any{"id": i + 1, "name": g})
	}
	m["genres"], m["status"], m["original_language"] = genres, t.Status, t.Language
	original := t.OriginalName
	if original == "" {
		original = t.Name
	}
	if t.Kind == "movie" {
		m["original_title"] = original
	} else {
		m["original_name"] = original
	}
	m["vote_average"], m["vote_count"] = t.Score, t.Votes
	m["spoken_languages"] = []map[string]any{{"iso_639_1": t.Language, "english_name": t.LanguageName}}
	if t.Kind == "movie" {
		m["runtime"] = t.Runtime
		return
	}
	m["episode_run_time"] = []int{}
	m["last_episode_to_air"] = map[string]any{"runtime": nilIfZero(t.Runtime)}
}

// releaseDates lists each date under its own country, as TMDB does, with the time of day it appends.
func releaseDates(t Title) []map[string]any {
	var out []map[string]any
	add := func(kind int, dates []string) {
		for i, d := range dates {
			out = append(out, map[string]any{
				"iso_3166_1":    fmt.Sprintf("C%d", kind*100+i),
				"release_dates": []map[string]any{{"type": kind, "release_date": d + "T00:00:00.000Z"}},
			})
		}
	}
	add(3, t.Theatrical)
	add(4, t.Digital)
	return nonNil(out)
}

func nilIfZero(n int) any {
	if n == 0 {
		return nil
	}
	return n
}

func nilIfEmpty(s string) any {
	if s == "" {
		return nil
	}
	return s
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(v); err != nil {
		fmt.Println("tmdbfake:", err)
	}
}

func (f *Fake) summaries(kind string, ids []int) map[string]any {
	results := []map[string]any{}
	for _, id := range ids {
		if o, ok := f.find(kind, strconv.Itoa(id)); ok {
			results = append(results, f.summary(o, false))
		}
	}
	return map[string]any{"results": results}
}
