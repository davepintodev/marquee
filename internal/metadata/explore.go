package metadata

import (
	"context"
	"net/url"
	"strconv"
)

// maxListed is as many titles of one TMDB list as marquee reads; a page is twenty.
const maxListed = 20

// Recommendations returns the titles TMDB recommends to someone who has
// the one given, in its order. It lists only titles with a name and a poster.
func (c *Client) Recommendations(ctx context.Context, kind string, id int) ([]Summary, error) {
	return c.listOfKind(ctx, kind, "/"+apiKind(kind)+"/"+strconv.Itoa(id)+"/recommendations", nil)
}

// Discover returns the first page of TMDB's discover list for a kind with
// the filters in q, which are TMDB's own parameter names. It lists only
// titles with a name and a poster.
func (c *Client) Discover(ctx context.Context, kind string, q url.Values) ([]Summary, error) {
	return c.listOfKind(ctx, kind, "/discover/"+apiKind(kind), q)
}

func (c *Client) listOfKind(ctx context.Context, kind, path string, q url.Values) ([]Summary, error) {
	var v struct {
		Results []rawTitle `json:"results"`
	}
	if err := c.getJSON(ctx, path, q, &v); err != nil {
		return nil, err
	}
	out := []Summary{}
	for _, r := range v.Results {
		// TMDB lists unannounced stubs with no poster, which a shelf cannot show.
		if s := r.summary(kind); s.Title != "" && s.PosterPath != "" && len(out) < maxListed {
			out = append(out, s)
		}
	}
	return out, nil
}
