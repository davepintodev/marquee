package aiostreams

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"sync/atomic"
	"time"

	"github.com/davepintodev/marquee/internal/config"
)

// The errors callers branch on. None carries the instance's address or
// credentials, so each may be logged and shown.
var (
	ErrRateLimited = errors.New("aiostreams: rate limited")
	ErrRejected    = errors.New("aiostreams: refused the credentials")
	ErrUnavailable = errors.New("aiostreams: not answering")
)

const (
	defaultTimeout = 90 * time.Second
	maxBodyBytes   = 32 << 20
)

var manifestRe = regexp.MustCompile(`^(https?://[^/]+(?:/[^/]+)*?)/stremio/([^/]+)/([^/]+)/manifest\.json$`)

// ErrManifest is returned for a manifest URL of the wrong shape; its text
// never repeats the URL.
var ErrManifest = errors.New("must look like https://<host>/stremio/<uuid>/<password>/manifest.json")

type Options struct {
	// Manifest is the instance's Stremio manifest URL. The search API's
	// address and its Basic-auth credentials (the uuid and the encrypted
	// password, which the API accepts) are derived from it.
	Manifest config.Secret
	// Timeout bounds one search; zero is ninety seconds, because a search
	// fans out to every addon and the debrid.
	Timeout time.Duration
}

type Client struct {
	target atomic.Pointer[target]
	http   *http.Client
}

type target struct {
	base       string
	user, pass config.Secret
}

func New(o Options) (*Client, error) {
	t, err := parseManifest(o.Manifest)
	if err != nil {
		return nil, err
	}
	if o.Timeout == 0 {
		o.Timeout = defaultTimeout
	}
	// Go's default transport keeps two idle connections per host, too few
	// for the searches and pings a screen sends AIOStreams side by side.
	tr := http.DefaultTransport.(*http.Transport).Clone()
	tr.MaxIdleConns, tr.MaxIdleConnsPerHost, tr.IdleConnTimeout = 16, 8, 30*time.Second
	c := &Client{http: &http.Client{Timeout: o.Timeout, Transport: tr}}
	c.target.Store(t)
	return c, nil
}

func parseManifest(manifest config.Secret) (*target, error) {
	m := manifestRe.FindStringSubmatch(manifest.Reveal())
	if m == nil {
		return nil, ErrManifest
	}
	return &target{base: m[1], user: config.Secret(m[2]), pass: config.Secret(m[3])}, nil
}

// CheckManifest says whether a manifest URL has the shape marquee can use.
func CheckManifest(manifest config.Secret) error {
	_, err := parseManifest(manifest)
	return err
}

// SetManifest points the client at another instance; a search already sent keeps the old one.
func (c *Client) SetManifest(manifest config.Secret) error {
	t, err := parseManifest(manifest)
	if err != nil {
		return err
	}
	c.target.Store(t)
	return nil
}

// Search returns the releases for a Stremio id of the given type
// ("movie" or "series"): tt123, tmdb:1, tt123:1:2 or tvdb:1:1:2. No
// results is an empty slice and a nil error; anything that stops AIOStreams
// from answering is one of the errors above, so a caller never mistakes an
// outage for an empty catalogue.
func (c *Client) Search(ctx context.Context, typ, id string) ([]Stream, error) {
	q := url.Values{"type": {typ}, "id": {id}}
	t := c.target.Load()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, t.base+"/api/v1/search?"+q.Encode(), nil)
	if err != nil {
		return nil, ErrUnavailable
	}
	req.SetBasicAuth(t.user.Reveal(), t.pass.Reveal())
	req.Header.Set("User-Agent", "marquee")
	resp, err := c.http.Do(req)
	if err != nil {
		// A *url.Error quotes the request URL, which holds the host.
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		return nil, ErrUnavailable
	}
	defer func() {
		// Reading what is left lets the connection go back to the pool.
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 64<<10))
		_ = resp.Body.Close()
	}()
	switch {
	case resp.StatusCode == http.StatusTooManyRequests:
		return nil, ErrRateLimited
	case resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden:
		return nil, ErrRejected
	case resp.StatusCode != http.StatusOK:
		return nil, ErrUnavailable
	}
	var body struct {
		Success bool `json:"success"`
		Data    struct {
			Results []Stream `json:"results"`
		} `json:"data"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, maxBodyBytes)).Decode(&body); err != nil || !body.Success {
		return nil, ErrUnavailable
	}
	if body.Data.Results == nil {
		return []Stream{}, nil
	}
	return body.Data.Results, nil
}

// Ping reads the instance's manifest: it proves AIOStreams answers and
// accepts the uuid and password without a search, which on a cold instance
// can outlast any short timeout.
func (c *Client) Ping(ctx context.Context) error {
	t := c.target.Load()
	u := t.base + "/stremio/" + url.PathEscape(t.user.Reveal()) + "/" + url.PathEscape(t.pass.Reveal()) + "/manifest.json"
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return ErrUnavailable
	}
	req.Header.Set("User-Agent", "marquee")
	resp, err := c.http.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		return ErrUnavailable
	}
	defer func() {
		// Reading what is left lets the connection go back to the pool.
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 64<<10))
		_ = resp.Body.Close()
	}()
	var body struct {
		ID    string `json:"id"`
		Error struct {
			Code string `json:"code"`
		} `json:"error"`
	}
	decoded := json.NewDecoder(io.LimitReader(resp.Body, maxBodyBytes)).Decode(&body) == nil
	switch {
	case resp.StatusCode == http.StatusTooManyRequests:
		return ErrRateLimited
	case resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden:
		return ErrRejected
	// AIOStreams answers a wrong uuid or password with 400 and this code.
	case resp.StatusCode == http.StatusBadRequest && decoded && body.Error.Code == "USER_INVALID_DETAILS":
		return ErrRejected
	case resp.StatusCode != http.StatusOK || !decoded || body.ID == "":
		return ErrUnavailable
	}
	return nil
}
