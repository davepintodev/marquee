package fake_test

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/getkin/kin-openapi/openapi3"
	"github.com/getkin/kin-openapi/routers"

	"github.com/davepintodev/marquee/internal/apitest"
	"github.com/davepintodev/marquee/internal/config"
	"github.com/davepintodev/marquee/internal/fake"
	"github.com/davepintodev/marquee/internal/httpapi"
)

func loadSpec(t *testing.T) (*openapi3.T, routers.Router) {
	t.Helper()
	return apitest.LoadSpec(t)
}

func startFake(t *testing.T) *httptest.Server {
	t.Helper()
	return startFakeTick(t, 5*time.Millisecond)
}

func startFakeTick(t *testing.T, tick time.Duration) *httptest.Server {
	t.Helper()
	f := fake.New(fake.Options{Tick: tick, Step: 10})
	srv := httptest.NewServer(f)
	t.Cleanup(func() { f.Close(); srv.Close() })
	return srv
}

type call struct {
	method, path, body string
	status             int
}

var calls = map[string]call{
	"getWall":              {"GET", "/api/wall", "", 200},
	"getExplore":           {"GET", "/api/explore", "", 200},
	"discoverTitles":       {"GET", "/api/discover?kind=series&decade=2020&release=upcoming&page=1", "", 200},
	"searchTitles":         {"GET", "/api/search?q=dune", "", 200},
	"listTitles":           {"GET", "/api/titles", "", 200},
	"addTitle":             {"POST", "/api/titles", `{"kind":"series","tmdbId":83867,"monitor":"first_season"}`, 201},
	"getTitle":             {"GET", "/api/titles/series-1408", "", 200},
	"updateTitle":          {"PATCH", "/api/titles/movie-693134", `{"monitored":false}`, 200},
	"removeTitle":          {"DELETE", "/api/titles/movie-13187", "", 204},
	"searchTitleNow":       {"POST", "/api/titles/movie-335984/search", "", 200},
	"markWrongFile":        {"POST", "/api/titles/movie-687163/wrong-file", `{"reSearch":false}`, 200},
	"markEpisodeWrongFile": {"POST", "/api/titles/series-1408/episodes/s01e01/wrong-file", "", 200},
	"rescanTitle":          {"POST", "/api/titles/movie-329865/rescan", "", 200},
	"rescanLibrary":        {"POST", "/api/library/rescan", "", 200},
	"updateEpisode":        {"PATCH", "/api/titles/series-1408/episodes/s04e02", `{"monitored":false}`, 200},
	"updateSeason":         {"PUT", "/api/titles/series-1408/seasons/4", `{"monitored":false}`, 200},
	"searchEpisodeNow":     {"POST", "/api/titles/series-1408/episodes/s04e02/search", "", 200},
	"listReleases":         {"GET", "/api/titles/series-1408/releases?episode=s04e02", "", 200},
	"grabRelease":          {"POST", "/api/titles/movie-335984/releases/rel-movie-1/grab", "", 202},
	"listDownloads":        {"GET", "/api/downloads", "", 200},
	"pauseAllDownloads":    {"POST", "/api/downloads/pause", "", 200},
	"resumeAllDownloads":   {"POST", "/api/downloads/resume", "", 200},
	"pauseDownload":        {"POST", "/api/downloads/dl-1/pause", "", 200},
	"resumeDownload":       {"POST", "/api/downloads/dl-1/resume", "", 200},
	"cancelDownload":       {"POST", "/api/downloads/dl-3/cancel", "", 204},
	"pauseTitleDownloads":  {"POST", "/api/titles/movie-693134/downloads/pause", "", 200},
	"resumeTitleDownloads": {"POST", "/api/titles/movie-693134/downloads/resume", "", 200},
	"cancelTitleDownloads": {"POST", "/api/titles/series-1408/downloads/cancel", "", 204},
	"listHistory":          {"GET", "/api/history", "", 200},
	"retryHistoryEntry":    {"POST", "/api/history/h-failed-stalled/retry", "", 200},
	"streamEvents":         {"GET", "/api/events", "", 200},
	"getImage":             {"GET", "/api/images/poster/movie-438631", "", 200},
	"getHealth":            {"GET", "/api/health", "", 200},
	"listProfiles":         {"GET", "/api/profiles", "", 200},
	"createProfile":        {"POST", "/api/profiles", `{"name":"kids","qualities":["WEBDL-1080p","WEBDL-720p"],"reject":["truehd"],"sizeLimits":{"minMb":0,"maxMb":8000},"audioLanguages":["en","es"]}`, 201},
	"updateProfile":        {"PUT", "/api/profiles/everything", `{"qualities":["WEBDL-2160p","WEBDL-1080p"],"prefer":["dd+"]}`, 200},
	"deleteProfile":        {"DELETE", "/api/profiles/default", "", 409},
	"getSettings":          {"GET", "/api/settings", "", 200},
	"updateSettings":       {"PATCH", "/api/settings", `{"rescan_interval":"15m","jellyfin_url":"http://jellyfin.example.test:8096"}`, 200},
	"markNotInterested":    {"PUT", "/api/titles/series-95396/not-interested", "", 204},
	"unmarkNotInterested":  {"DELETE", "/api/titles/series-95396/not-interested", "", 204},
	"getTitleAbout":        {"GET", "/api/titles/series-95396/about", "", 200},
	"getPersonImage":       {"GET", "/api/people/9/image", "", 404},
	"getPerson":            {"GET", "/api/people/1024", "", 200},
	"getTitleSubtitles":    {"GET", "/api/titles/series-1408/subtitles", "", 200},
	"getFileIdentity":      {"GET", "/api/files/identity?library=series&path=House+%282004%29%2FSeason+01%2FHouse+%282004%29+-+S01E03E04+-+Occam%27s+Razor.mkv", "", 200},
}

func do(t *testing.T, srv *httptest.Server, c call, path string) *http.Response {
	t.Helper()
	req, err := http.NewRequest(c.method, srv.URL+path, strings.NewReader(c.body))
	if err != nil {
		t.Fatal(err)
	}
	if c.body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := srv.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	return resp
}

func validate(t *testing.T, router routers.Router, c call, path string, resp *http.Response, status int) {
	t.Helper()
	apitest.Validate(t, router, c.method, path, c.body, resp, status)
}

// stillTick keeps the fixture downloads where they are, so the cases that
// pause or cancel one never find it finished.
const stillTick = time.Hour

func TestEveryOperationIsCoveredAndMatchesItsSchema(t *testing.T) {
	t.Parallel()
	doc, router := loadSpec(t)
	srv := startFakeTick(t, stillTick)

	seen := map[string]bool{}
	for path, item := range doc.Paths.Map() {
		for method, op := range item.Operations() {
			c, ok := calls[op.OperationID]
			if !ok {
				t.Errorf("%s %s (%s) has no case in the contract test", method, path, op.OperationID)
				continue
			}
			seen[op.OperationID] = true
			if c.method != method {
				t.Errorf("%s: case uses %s, contract says %s", op.OperationID, c.method, method)
			}
		}
	}
	for id := range calls {
		if !seen[id] {
			t.Errorf("case %s is not an operation of the contract", id)
		}
	}

	for id, c := range calls {
		t.Run(id, func(t *testing.T) {
			if id == "streamEvents" {
				return // an endless stream; TestEventsStreamEmitsProgressForARunningDownload covers it
			}
			resp := do(t, srv, c, c.path)
			defer func() { _ = resp.Body.Close() }()
			if resp.StatusCode != c.status {
				t.Fatalf("status %d, want %d", resp.StatusCode, c.status)
			}
			validate(t, router, c, c.path, resp, c.status)
		})
	}
}

// A token-protected fake, as `marquee --fake` serves it with MARQUEE_API_TOKEN set.
func TestEveryOperationAnswers401WithoutTheTokenAndNormallyWithIt(t *testing.T) {
	t.Parallel()
	_, router := loadSpec(t)
	f := fake.New(fake.Options{Tick: stillTick, Step: 10})
	srv := httptest.NewServer(httpapi.RequireToken(config.Secret("fake-token"), "", f))
	t.Cleanup(func() { f.Close(); srv.Close() })

	send := func(c call, header map[string]string, cookie *http.Cookie) *http.Response {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		t.Cleanup(cancel)
		req, err := http.NewRequestWithContext(ctx, c.method, srv.URL+c.path, strings.NewReader(c.body))
		if err != nil {
			t.Fatal(err)
		}
		if c.body != "" {
			req.Header.Set("Content-Type", "application/json")
		}
		for k, v := range header {
			req.Header.Set(k, v)
		}
		if cookie != nil {
			req.AddCookie(cookie)
		}
		resp, err := srv.Client().Do(req)
		if err != nil {
			t.Fatal(err)
		}
		return resp
	}
	bearer := map[string]string{"Authorization": "Bearer fake-token"}

	for id, c := range calls {
		t.Run(id, func(t *testing.T) {
			resp := send(c, nil, nil)
			if resp.StatusCode != 401 {
				_ = resp.Body.Close()
				t.Fatalf("without the token: %d, want 401", resp.StatusCode)
			}
			validate(t, router, c, c.path, resp, 401)
			_ = resp.Body.Close()

			resp = send(c, bearer, nil)
			if resp.StatusCode != c.status {
				_ = resp.Body.Close()
				t.Fatalf("with the token: %d, want %d", resp.StatusCode, c.status)
			}
			if id == "streamEvents" {
				_ = resp.Body.Close() // an endless stream; only its status is checked
				return
			}
			validate(t, router, c, c.path, resp, c.status)
			_ = resp.Body.Close()
		})
	}

	// The two operations a browser loads without a header take the session instead.
	resp := send(calls["listDownloads"], bearer, nil)
	_ = resp.Body.Close()
	var session *http.Cookie
	for _, ck := range resp.Cookies() {
		if ck.Name == "marquee_session" {
			session = ck
		}
	}
	if session == nil {
		t.Fatal("a bearer request got no session cookie")
	}
	for _, id := range []string{"getImage", "streamEvents"} {
		c := calls[id]
		resp := send(c, nil, session)
		if resp.StatusCode != c.status {
			t.Errorf("%s with the session: %d, want %d", id, resp.StatusCode, c.status)
		} else if id == "getImage" {
			validate(t, router, c, c.path, resp, c.status)
		}
		_ = resp.Body.Close()
	}
}

func TestMissingResourcesAnswerWithTheContractsError(t *testing.T) {
	t.Parallel()
	doc, router := loadSpec(t)
	srv := startFake(t)
	swap := strings.NewReplacer(
		"series-1408", "series-1", "movie-693134", "movie-1", "movie-13187", "movie-1",
		"movie-329865", "movie-1", "movie-335984", "movie-1", "movie-438631", "movie-1", "movie-687163", "movie-1",
		"h-failed-stalled", "h-none", "rel-movie-1", "rel-none", "series-95396", "series-1", "people/9", "people/8", "people/1024", "people/8",
		"dl-1", "dl-none", "dl-3", "dl-none", "S01E03E04", "S09E99", "/profiles/everything", "/profiles/ghost", "/profiles/default", "/profiles/ghost",
	)
	for path, item := range doc.Paths.Map() {
		for _, op := range item.Operations() {
			if op.Responses.Status(404) == nil {
				continue
			}
			c := calls[op.OperationID]
			p := swap.Replace(c.path)
			if op.OperationID == "addTitle" {
				c.body, p = `{"kind":"movie","tmdbId":1}`, c.path
			}
			if p == c.path && op.OperationID != "addTitle" {
				t.Errorf("%s (%s): case has nothing to make missing", op.OperationID, path)
				continue
			}
			t.Run(op.OperationID, func(t *testing.T) {
				resp := do(t, srv, c, p)
				defer func() { _ = resp.Body.Close() }()
				if resp.StatusCode != 404 {
					t.Fatalf("status %d, want 404", resp.StatusCode)
				}
				validate(t, router, c, p, resp, 404)
			})
		}
	}
}

func TestEventsStreamEmitsProgressForARunningDownload(t *testing.T) {
	t.Parallel()
	doc, _ := loadSpec(t)
	srv := startFake(t)
	schema := doc.Components.Schemas["ProgressEvent"].Value

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, "GET", srv.URL+"/api/events", nil)
	resp, err := srv.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = resp.Body.Close() }()
	if ct := resp.Header.Get("Content-Type"); ct != "text/event-stream" {
		t.Fatalf("content type %q", ct)
	}

	var percents []int
	var name string
	sc := bufio.NewScanner(resp.Body)
	for sc.Scan() && len(percents) < 2 {
		line := sc.Text()
		switch {
		case strings.HasPrefix(line, "event: "):
			name = strings.TrimPrefix(line, "event: ")
		case strings.HasPrefix(line, "data: ") && name == "progress":
			var v map[string]any
			if err := json.Unmarshal([]byte(strings.TrimPrefix(line, "data: ")), &v); err != nil {
				t.Fatal(err)
			}
			if v["downloadId"] != "dl-1" {
				continue
			}
			if err := schema.VisitJSON(v); err != nil {
				t.Fatalf("progress event does not match its schema: %v", err)
			}
			percents = append(percents, int(v["percent"].(float64)))
		}
	}
	if len(percents) < 2 {
		t.Fatalf("want two progress events, got %v (%v)", percents, sc.Err())
	}
	if percents[1] <= percents[0] {
		t.Errorf("progress did not advance: %v", percents)
	}
}

func getJSON(t *testing.T, srv *httptest.Server, path string, v any) {
	t.Helper()
	resp, err := srv.Client().Get(srv.URL + path)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = resp.Body.Close() }()
	if err := json.NewDecoder(resp.Body).Decode(v); err != nil {
		t.Fatal(err)
	}
}

func TestFixturesShowEveryBadgeState(t *testing.T) {
	t.Parallel()
	srv := startFakeTick(t, time.Hour)
	var w struct {
		Items []struct {
			Title struct {
				Badge *struct {
					State, Label string
				}
			}
		}
	}
	getJSON(t, srv, "/api/wall", &w)
	labels := map[string]map[string]bool{}
	for _, it := range w.Items {
		if b := it.Title.Badge; b != nil {
			if labels[b.State] == nil {
				labels[b.State] = map[string]bool{}
			}
			labels[b.State][b.Label] = true
		}
	}
	want := map[string]string{
		"downloaded": "Downloaded", "wanted": "Wanted", "not_found": "Not found", "downloading": "Downloading 43%",
		"stalled": "Stuck", "missing": "Not monitored", "partial_season": "Season 8 · 19 not downloaded",
	}
	for state, label := range want {
		if !labels[state][label] {
			t.Errorf("badge %s: want %q among %v", state, label, labels[state])
		}
	}
}

func TestAddingATitleIsIdempotentAndItAppearsInTheLibrary(t *testing.T) {
	t.Parallel()
	srv := startFake(t)
	post := func() int {
		resp, err := srv.Client().Post(srv.URL+"/api/titles", "application/json", bytes.NewBufferString(`{"kind":"movie","tmdbId":438631}`))
		if err != nil {
			t.Fatal(err)
		}
		_ = resp.Body.Close()
		return resp.StatusCode
	}
	if got := post(); got != 201 {
		t.Fatalf("first add: %d", got)
	}
	if got := post(); got != 200 {
		t.Fatalf("second add: %d, want 200 and no change", got)
	}
	var lib struct{ Titles []struct{ ID string } }
	getJSON(t, srv, "/api/titles", &lib)
	n := 0
	for _, x := range lib.Titles {
		if x.ID == "movie-438631" {
			n++
		}
	}
	if n != 1 {
		t.Errorf("title is in the library %d times", n)
	}
}

func TestAGrabbedReleaseDownloadsAndTheTitleBecomesDownloaded(t *testing.T) {
	t.Parallel()
	srv := startFake(t)
	resp, err := srv.Client().Post(srv.URL+"/api/titles/movie-335984/releases/rel-movie-1/grab", "application/json", nil)
	if err != nil {
		t.Fatal(err)
	}
	_ = resp.Body.Close()
	if resp.StatusCode != 202 {
		t.Fatalf("grab: %d", resp.StatusCode)
	}
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		var title struct{ Badge struct{ State string } }
		getJSON(t, srv, "/api/titles/movie-335984", &title)
		if title.Badge.State == "downloaded" {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("title never became downloaded")
}

func TestRetryingTwiceIsRefused(t *testing.T) {
	t.Parallel()
	srv := startFake(t)
	retry := func() int {
		resp, err := srv.Client().Post(srv.URL+"/api/history/h-failed-fake/retry", "application/json", nil)
		if err != nil {
			t.Fatal(err)
		}
		_ = resp.Body.Close()
		return resp.StatusCode
	}
	if got := retry(); got != 200 {
		t.Fatalf("first retry: %d", got)
	}
	if got := retry(); got != 409 {
		t.Fatalf("second retry: %d, want 409", got)
	}
}

func TestGetTitleSaysEpisodesExistOnlyOnceTheSeriesIsAdded(t *testing.T) {
	t.Parallel()
	doc, _ := loadSpec(t)
	op := doc.Paths.Find("/api/titles/{id}").Get
	if op.Responses.Status(404) == nil {
		t.Fatal("getTitle must document its 404")
	}
	for _, want := range []string{"not in the library", "404", "added"} {
		if !strings.Contains(op.Description, want) {
			t.Errorf("getTitle's description must say %q: %q", want, op.Description)
		}
	}
}
