package fake

import "net/http"

// exploreShelf is a shelf of the fixtures, naming its titles by id.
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

// explore serves the fixture shelves minus whatever is in the library, so
// adding a title makes it leave its shelves; a shelf left empty is dropped.
func (f *Fake) explore(w http.ResponseWriter, _ *http.Request) {
	shelves := []exploreShelfOut{}
	for _, sh := range f.exploreShelves.Shelves {
		out := exploreShelfOut{ID: sh.ID, Label: sh.Label, Reason: sh.Reason, Items: []summary{}}
		for _, id := range sh.Items {
			if t := f.find(id); t != nil && !t.InLibrary {
				out.Items = append(out.Items, f.summary(t))
			}
		}
		if len(out.Items) > 0 {
			shelves = append(shelves, out)
		}
	}
	write(w, http.StatusOK, map[string]any{"shelves": shelves})
}
