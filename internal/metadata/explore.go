package metadata

import (
	"context"
	"net/url"
	"strconv"
)

// maxListed is as many titles of one TMDB list as marquee reads; a page is twenty.
const maxListed = 20

// maxPages is the last page TMDB's lists serve, whatever total they report.
const maxPages = 500

// Recommendations returns the titles TMDB recommends to someone who has
// the one given, in its order. It lists only titles with a name and a poster.
func (c *Client) Recommendations(ctx context.Context, kind string, id int) ([]Summary, error) {
	items, _, err := c.listOfKind(ctx, kind, "/"+apiKind(kind)+"/"+strconv.Itoa(id)+"/recommendations", nil)
	return items, err
}

// Discover returns the first page of TMDB's discover list for a kind with
// the filters in q, which are TMDB's own parameter names. It lists only
// titles with a name and a poster.
func (c *Client) Discover(ctx context.Context, kind string, q url.Values) ([]Summary, error) {
	items, _, err := c.listOfKind(ctx, kind, "/discover/"+apiKind(kind), q)
	return items, err
}

// DiscoverPage is one page of a discover list and how many pages it has.
type DiscoverPage struct {
	Items      []Summary
	TotalPages int
}

// DiscoverAt returns the given page of TMDB's discover list, as Discover
// does the first.
func (c *Client) DiscoverAt(ctx context.Context, kind string, q url.Values, page int) (DiscoverPage, error) {
	paged := url.Values{}
	for k, v := range q {
		paged[k] = v
	}
	paged.Set("page", strconv.Itoa(page))
	items, total, err := c.listOfKind(ctx, kind, "/discover/"+apiKind(kind), paged)
	return DiscoverPage{Items: items, TotalPages: min(total, maxPages)}, err
}

func (c *Client) listOfKind(ctx context.Context, kind, path string, q url.Values) ([]Summary, int, error) {
	var v struct {
		Results    []rawTitle `json:"results"`
		TotalPages int        `json:"total_pages"`
	}
	if err := c.getJSON(ctx, path, q, &v); err != nil {
		return nil, 0, err
	}
	out := []Summary{}
	for _, r := range v.Results {
		// TMDB lists unannounced stubs with no poster, which a shelf cannot show.
		if s := r.summary(kind); s.Title != "" && s.PosterPath != "" && len(out) < maxListed {
			out = append(out, s)
		}
	}
	return out, v.TotalPages, nil
}

// StreamDate returns the day a movie first came out to stream: its earliest
// digital, physical or TV release in any country, or "" while it has none.
func (c *Client) StreamDate(ctx context.Context, id int) (string, error) {
	var v struct {
		Results []struct {
			Dates []struct {
				Type int    `json:"type"`
				Date string `json:"release_date"`
			} `json:"release_dates"`
		} `json:"results"`
	}
	if err := c.getJSON(ctx, "/movie/"+strconv.Itoa(id)+"/release_dates", nil, &v); err != nil {
		return "", err
	}
	first := ""
	for _, country := range v.Results {
		for _, d := range country.Dates {
			// TMDB numbers digital, physical and TV releases 4, 5 and 6, after the cinema ones.
			day := dayOf(d.Date)
			if d.Type >= digitalRelease && day != "" && (first == "" || day < first) {
				first = day
			}
		}
	}
	return first, nil
}
