package fake

import (
	"net/http"
	"slices"
	"strconv"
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

// discoverPage is small so a handful of fixture titles still page.
const discoverPage = 4

var seriesLacks = map[string]bool{"history": true, "horror": true, "music": true, "romance": true, "thriller": true}

// discover answers from the fixture titles not in the library, filtered by
// kind and decade only; the other filters are checked and ignored.
func (f *Fake) discover(w http.ResponseWriter, r *http.Request) {
	in := r.URL.Query()
	kind := in.Get("kind")
	if kind == "" {
		kind = "movie"
	}
	if kind != "movie" && kind != "series" {
		fail(w, http.StatusBadRequest, "kind is movie or series")
		return
	}
	if kind == "series" && seriesLacks[in.Get("genre")] {
		fail(w, http.StatusBadRequest, "series have no genre "+in.Get("genre"))
		return
	}
	if r := in.Get("release"); r != "" && r != "out" && r != "upcoming" {
		fail(w, http.StatusBadRequest, "release is out or upcoming")
		return
	}
	decade, page := 0, 1
	if d := in.Get("decade"); d != "" {
		n, err := strconv.Atoi(d)
		if err != nil || n%10 != 0 {
			fail(w, http.StatusBadRequest, "decade is a year ending in 0, from 1900 to 2090")
			return
		}
		decade = n
	}
	if p := in.Get("page"); p != "" {
		n, err := strconv.Atoi(p)
		if err != nil || n < 1 || n > 500 {
			fail(w, http.StatusBadRequest, "page is from 1 to 500")
			return
		}
		page = n
	}
	var all []*entry
	for _, t := range f.titles {
		if t.Kind == kind && !t.InLibrary && !t.hidden && (decade == 0 || t.Year/10*10 == decade) {
			all = append(all, t)
		}
	}
	results := []summary{}
	for _, t := range all[min(len(all), (page-1)*discoverPage):min(len(all), page*discoverPage)] {
		results = append(results, f.summary(t))
	}
	pages := (len(all) + discoverPage - 1) / discoverPage
	write(w, http.StatusOK, map[string]any{"results": results, "page": page, "totalPages": pages})
}
