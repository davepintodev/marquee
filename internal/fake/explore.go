package fake

import (
	"net/http"
	"slices"
	"strings"
)

const becauseSeeds = 4

type exploreShelf struct {
	ID     string   `json:"id"`
	Label  string   `json:"label"`
	Reason string   `json:"reason"`
	Items  []string `json:"items"`
}

type exploreShelfOut struct {
	ID     string    `json:"id"`
	Label  string    `json:"label"`
	Reason string    `json:"reason"`
	Items  []summary `json:"items"`
}

// An empty library has no because shelf, as in the real service.
func (f *Fake) becauseReason() string {
	var lib []*entry
	for _, t := range f.titles {
		if t.InLibrary {
			lib = append(lib, t)
		}
	}
	slices.SortStableFunc(lib, func(a, b *entry) int { return b.added - a.added })
	var names []string
	for _, t := range lib[:min(becauseSeeds, len(lib))] {
		names = append(names, t.Title)
	}
	switch len(names) {
	case 0:
		return ""
	case 1:
		return "Because you have " + names[0]
	}
	return "Because you have " + strings.Join(names[:len(names)-1], ", ") + " and " + names[len(names)-1]
}

func (f *Fake) explore(w http.ResponseWriter, _ *http.Request) {
	shelves := []exploreShelfOut{}
	for _, sh := range f.exploreShelves.Shelves {
		if sh.ID == "because" {
			if sh.Reason = f.becauseReason(); sh.Reason == "" {
				continue
			}
		}
		out := exploreShelfOut{ID: sh.ID, Label: sh.Label, Reason: sh.Reason, Items: []summary{}}
		for _, id := range sh.Items {
			if t := f.find(id); t != nil && !t.InLibrary && !t.hidden {
				out.Items = append(out.Items, f.summary(t))
			}
		}
		if len(out.Items) > 0 {
			shelves = append(shelves, out)
		}
	}
	write(w, http.StatusOK, map[string]any{"shelves": shelves})
}

func (f *Fake) markNotInterested(w http.ResponseWriter, r *http.Request) {
	t := f.find(r.PathValue("id"))
	if t == nil {
		fail(w, http.StatusNotFound, "no such title")
		return
	}
	if t.InLibrary {
		fail(w, http.StatusConflict, "this title is in the library; remove it first")
		return
	}
	t.hidden = true
	w.WriteHeader(http.StatusNoContent)
}

func (f *Fake) unmarkNotInterested(w http.ResponseWriter, r *http.Request) {
	t := f.find(r.PathValue("id"))
	if t == nil {
		fail(w, http.StatusNotFound, "no such title")
		return
	}
	t.hidden = false
	w.WriteHeader(http.StatusNoContent)
}
