package fake

import "net/http"

// subtitle is what the fake subfit says about one file; a downloaded file
// the fixture does not list is one subfit has never seen.
type subtitle struct {
	State       string `json:"state"`
	Reason      string `json:"reason,omitempty"`
	ProcessedAt string `json:"processedAt,omitempty"`
}

type subtitleFile struct {
	Episode string `json:"episode,omitempty"`
	subtitle
}

func (f *Fake) titleSubtitles(w http.ResponseWriter, r *http.Request) {
	t := f.find(r.PathValue("id"))
	if t == nil || !t.InLibrary {
		fail(w, http.StatusNotFound, "no such title in the library")
		return
	}
	known := f.subtitles[t.id()]
	files := []subtitleFile{}
	if t.Kind == "movie" {
		if s, ok := known["movie"]; ok && t.State == "downloaded" {
			files = append(files, subtitleFile{subtitle: s})
		}
	}
	for _, s := range t.Seasons {
		for _, e := range s.Episodes {
			if sub, ok := known[epID(s, e)]; ok && e.State == "downloaded" {
				files = append(files, subtitleFile{Episode: epID(s, e), subtitle: sub})
			}
		}
	}
	write(w, http.StatusOK, map[string]any{"files": files})
}
