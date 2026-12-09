package httpapi

import (
	"fmt"
	"path"
	"slices"
	"time"

	"github.com/davepintodev/marquee/internal/aiostreams"
	"github.com/davepintodev/marquee/internal/catalog"
	"github.com/davepintodev/marquee/internal/chooser"
	"github.com/davepintodev/marquee/internal/metadata"
)

type badgeJSON struct {
	State        string `json:"state"`
	Label        string `json:"label"`
	Percent      *int   `json:"percent,omitempty"`
	Season       *int   `json:"season,omitempty"`
	MissingCount *int   `json:"missingCount,omitempty"`
}

func badgeOf(b *catalog.Badge) *badgeJSON {
	if b == nil {
		return nil
	}
	return &badgeJSON{State: b.State, Label: b.Label, Percent: b.Percent, Season: b.Season, MissingCount: b.MissingCount}
}

type summaryJSON struct {
	ID           string     `json:"id"`
	TMDBID       int        `json:"tmdbId"`
	Kind         string     `json:"kind"`
	Title        string     `json:"title"`
	Year         int        `json:"year"`
	Overview     string     `json:"overview"`
	PosterPath   string     `json:"posterPath"`
	BackdropPath string     `json:"backdropPath"`
	InLibrary    bool       `json:"inLibrary"`
	Monitored    *bool      `json:"monitored,omitempty"`
	Badge        *badgeJSON `json:"badge,omitempty"`
	NextSearchAt *time.Time `json:"nextSearchAt,omitempty"`

	SearchingEpisodes []string `json:"searchingEpisodes,omitempty"`
}

func imagePath(kind, id string) string { return "/api/images/" + kind + "/" + id }

func summaryOf(id string, kind string, tmdbID int, title string, year int, overview string) summaryJSON {
	return summaryJSON{
		ID: id, TMDBID: tmdbID, Kind: kind, Title: title, Year: year, Overview: overview,
		PosterPath: imagePath("poster", id), BackdropPath: imagePath("backdrop", id),
	}
}

func fromLibrary(t catalog.Title) summaryJSON {
	s := summaryOf(t.ID, t.Kind, t.TMDBID, t.Title, t.Year, t.Overview)
	s.InLibrary, s.Monitored, s.Badge = true, &t.Monitored, badgeOf(t.Badge)
	s.NextSearchAt = timeOrNil(t.NextSearchAt)
	for _, season := range t.Seasons {
		for _, e := range season.Episodes {
			if e.Monitored && (e.State == "wanted" || e.State == "searching" || e.State == "not_found") {
				s.SearchingEpisodes = append(s.SearchingEpisodes, catalog.EpisodeID(season.Number, e.Number))
			}
		}
	}
	return s
}

// fromTMDB describes a title seen in search or trending, with its library
// state when marquee already has it.
func fromTMDB(m metadata.Summary, library map[string]catalog.Title) summaryJSON {
	id := catalog.TitleID(m.Kind, m.TMDBID)
	if t, ok := library[id]; ok {
		return fromLibrary(t)
	}
	return summaryOf(id, m.Kind, m.TMDBID, m.Title, m.Year, m.Overview)
}

type episodeJSON struct {
	ID        string         `json:"id"`
	Number    int            `json:"number"`
	Name      string         `json:"name"`
	AirDate   string         `json:"airDate"`
	Monitored bool           `json:"monitored"`
	State     string         `json:"state"`
	Percent   *int           `json:"percent,omitempty"`
	File      *mediaFileJSON `json:"file,omitempty"`
	// Shared is every episode that shares this one's file, itself included.
	Shared       []string   `json:"sharedEpisodes,omitempty"`
	NextSearchAt *time.Time `json:"nextSearchAt"`
}

type seasonJSON struct {
	Number   int           `json:"number"`
	Badge    *badgeJSON    `json:"badge,omitempty"`
	Episodes []episodeJSON `json:"episodes"`
}

type titleJSON struct {
	summaryJSON
	Seasons        []seasonJSON   `json:"seasons"`
	Profile        *string        `json:"profile"`
	NextSearchAt   *time.Time     `json:"nextSearchAt"`
	HistorySummary string         `json:"historySummary"`
	History        []historyJSON  `json:"history"`
	File           *mediaFileJSON `json:"file,omitempty"`
}

type mediaFileJSON struct {
	Name       string     `json:"name"`
	SizeBytes  int64      `json:"sizeBytes"`
	Release    string     `json:"release,omitempty"`
	Quality    string     `json:"quality,omitempty"`
	Resolution string     `json:"resolution,omitempty"`
	Tags       []string   `json:"tags,omitempty"`
	ImportedAt *time.Time `json:"importedAt,omitempty"`
	Pick       bool       `json:"pick,omitempty"`
}

func mediaFileOf(f catalog.MediaFile) *mediaFileJSON {
	out := &mediaFileJSON{Name: path.Base(f.Path), SizeBytes: f.Size}
	if !f.FromRelease {
		return out
	}
	out.Release, out.Quality, out.Resolution = f.Release, f.Quality, f.Resolution
	out.Tags = chooser.ExtractTags(aiostreams.Stream{Filename: f.Release})
	out.ImportedAt = timeOrNil(f.ImportedAt)
	out.Pick = f.Picked
	return out
}

// titleOf shows a title; profile is the name it chose, or empty when it uses the default of its kind.
func titleOf(t catalog.Title, profile string, history []historyJSON, files map[catalog.EpisodeRef]catalog.MediaFile) titleJSON {
	out := titleJSON{summaryJSON: fromLibrary(t), Seasons: []seasonJSON{}, History: history, HistorySummary: summarize(t, history)}
	if profile != "" {
		out.Profile = &profile
	}
	out.NextSearchAt = timeOrNil(t.NextSearchAt)
	fileOf := func(season, number int) *mediaFileJSON {
		if f, ok := files[catalog.EpisodeRef{Season: season, Number: number}]; ok {
			return mediaFileOf(f)
		}
		return nil
	}
	if t.Kind == "movie" {
		out.File = fileOf(0, 0)
	}
	for _, s := range t.Seasons {
		sj := seasonJSON{Number: s.Number, Badge: badgeOf(s.Badge), Episodes: []episodeJSON{}}
		for _, e := range s.Episodes {
			sj.Episodes = append(sj.Episodes, episodeJSON{
				ID: catalog.EpisodeID(s.Number, e.Number), Number: e.Number, Name: e.Name,
				AirDate: e.AirDate, Monitored: e.Monitored, State: e.State, Percent: e.Percent, Shared: e.Shared,
				NextSearchAt: timeOrNil(e.NextSearchAt),
				File:         fileOf(s.Number, e.Number),
			})
		}
		out.Seasons = append(out.Seasons, sj)
	}
	return out
}

func timeOrNil(t time.Time) *time.Time {
	if t.IsZero() {
		return nil
	}
	return &t
}

func imageRefs(id string, m metadata.Summary) []catalog.ImageRef {
	return []catalog.ImageRef{
		{TitleID: id, Kind: "poster", Path: m.PosterPath},
		{TitleID: id, Kind: "backdrop", Path: m.BackdropPath},
	}
}

var reasonWords = map[string]string{
	"stalled": "stuck", "not_video": "not a video", "wrong_episode": "wrong episode",
	"too_small": "too small", "size_mismatch": "wrong size", "source_down": "source unavailable", "local_error": "disk error", "duplicate_episode": "duplicate episode",
	"caching_timeout": "TorBox took too long",
}

// summarize says in one sentence what was tried, such as "Tried 3
// releases, 2 not a video, 1 stuck." The reasons come most common first.
func summarize(t catalog.Title, history []historyJSON) string {
	if !t.Monitored {
		return "Not monitored."
	}
	tried := 0
	reasons := map[string]int{}
	var order []string
	for _, h := range history {
		switch h.Kind {
		case "failed":
			tried++
			if reasons[h.Reason] == 0 {
				order = append(order, h.Reason)
			}
			reasons[h.Reason]++
		case "imported", "would_grab":
			tried++
		}
	}
	if tried == 0 {
		return "Nothing tried yet."
	}
	out := fmt.Sprintf("Tried %d release", tried)
	if tried != 1 {
		out += "s"
	}
	slices.SortStableFunc(order, func(a, b string) int { return reasons[b] - reasons[a] })
	for _, r := range order {
		words := reasonWords[r]
		if words == "" {
			words = r
		}
		out += fmt.Sprintf(", %d %s", reasons[r], words)
	}
	return out + "."
}
