package httpapi

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/davepintodev/marquee/internal/catalog"
	"github.com/davepintodev/marquee/internal/subfit"
)

// Subtitles is the part of the subfit reader the API uses.
type Subtitles interface {
	Status(ctx context.Context, files []subfit.File) ([]subfit.FileStatus, error)
	Ping(ctx context.Context) error
}

type subtitleFileJSON struct {
	Episode     string     `json:"episode,omitempty"`
	State       string     `json:"state"`
	Reason      string     `json:"reason,omitempty"`
	ProcessedAt *time.Time `json:"processedAt,omitempty"`
}

// subtitles answers what subfit did with each file of a title. Subtitles are
// a nicety beside the title page: with no subfit, or one that cannot answer,
// the list is empty and the answer still 200, so the page never fails on it.
func (a *api) subtitles(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	files, err := a.Catalog.TrackedFiles(r.Context(), id)
	if errors.Is(err, catalog.ErrNotFound) {
		fail(w, http.StatusNotFound, "no such title in the library")
		return
	}
	if err != nil {
		a.internal(w, r, err)
		return
	}
	out := []subtitleFileJSON{}
	subtitles := a.lv().Subtitles
	if subtitles == nil {
		writeJSON(w, http.StatusOK, map[string]any{"files": out})
		return
	}
	kind, _, _ := parseTitleID(id)
	library := subfit.Library(kind)
	var asked []subfit.File
	for _, f := range files {
		if f.Have && f.Path != "" {
			asked = append(asked, subfit.File{Library: library, Path: f.Path})
		}
	}
	if len(asked) == 0 {
		writeJSON(w, http.StatusOK, map[string]any{"files": out})
		return
	}
	// The key holds every file asked about, so an import, a replace or a
	// delete asks subfit afresh.
	key := id
	for _, f := range asked {
		key += "\x00" + f.Path
	}
	known, err := a.subStates.get(r.Context(), key, func(ctx context.Context) ([]subfit.FileStatus, error) {
		return subtitles.Status(ctx, asked)
	})
	if err != nil {
		if r.Context().Err() == nil {
			a.Log.Warn("subfit's subtitle states are not available", "err", err)
		}
		writeJSON(w, http.StatusOK, map[string]any{"files": out})
		return
	}
	byPath := make(map[string]subfit.FileStatus, len(known))
	for _, k := range known {
		byPath[k.Path] = k
	}
	for _, f := range files {
		k, ok := byPath[f.Path]
		if !ok || !f.Have || f.Path == "" {
			continue
		}
		e := subtitleFileJSON{State: k.State, Reason: k.Reason}
		if kind == "series" {
			e.Episode = fmt.Sprintf("s%02de%02d", f.Season, f.Number)
		}
		if !k.ProcessedAt.IsZero() {
			t := k.ProcessedAt
			e.ProcessedAt = &t
		}
		out = append(out, e)
	}
	writeJSON(w, http.StatusOK, map[string]any{"files": out})
}

const maxSubfitProblems = 3

// checkSubfit warns, never fails: subfit down delays subtitles, and imports
// and downloads go on.
func (a *api) checkSubfit(ctx context.Context, subtitles Subtitles) check {
	const id, name = "subfit", "subfit"
	err := subtitles.Ping(ctx)
	var unhealthy *subfit.ErrUnhealthy
	var status *subfit.ErrStatus
	switch {
	case err == nil:
		return healthy(id, name, "Reachable and healthy.")
	case errors.As(err, &unhealthy):
		problems := unhealthy.Problems
		if len(problems) > maxSubfitProblems {
			problems = problems[:maxSubfitProblems]
		}
		msg := strings.Join(problems, "; ")
		if r := []rune(msg); len(r) > 300 {
			msg = string(r[:300]) + "…"
		}
		return warn(id, name, "subfit reports a problem: "+msg+". Imports still succeed; subtitles wait.")
	case errors.As(err, &status):
		return warn(id, name, fmt.Sprintf("subfit answered with an error (HTTP %d). Imports still succeed; subtitles wait.", status.Code))
	case timedOut(err):
		return warn(id, name, "subfit did not answer in time. Imports still succeed; subtitles wait.")
	}
	return warn(id, name, "subfit is not reachable. Imports still succeed; subtitles wait.")
}
