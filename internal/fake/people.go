package fake

import (
	"cmp"
	"net/http"
	"os"
	"slices"
	"strconv"
)

// personBio is what people.json adds to a cast member; the filmography is
// read from the cast of every title in about.json, matched by name, because
// the fixtures give the same actor a different id in each title.
type personBio struct {
	Biography    string `json:"biography"`
	KnownFor     string `json:"knownFor,omitempty"`
	Birthday     string `json:"birthday,omitempty"`
	Deathday     string `json:"deathday,omitempty"`
	PlaceOfBirth string `json:"placeOfBirth,omitempty"`
}

type personCredit struct {
	Title     summary  `json:"title"`
	Character string   `json:"character"`
	Score     *float64 `json:"score,omitempty"`
}

type personOut struct {
	PersonID    int    `json:"personId"`
	Name        string `json:"name"`
	ProfilePath string `json:"profilePath,omitempty"`
	personBio
	Credits []personCredit `json:"credits"`
}

func (f *Fake) person(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.Atoi(r.PathValue("personId"))
	name := ""
	if err == nil {
		for _, a := range f.aboutBy {
			for _, c := range a.Cast {
				if c.PersonID == id {
					name = c.Name
				}
			}
		}
	}
	if name == "" {
		fail(w, http.StatusNotFound, "TMDB has no such person")
		return
	}
	out := personOut{PersonID: id, Name: name, personBio: f.bios[name], Credits: []personCredit{}}
	if f.opts.ArtDir != "" {
		if _, err := os.Stat(ProfileFile(f.opts.ArtDir, id)); err == nil {
			out.ProfilePath = "/api/people/" + strconv.Itoa(id) + "/image"
		}
	}
	for titleID, a := range f.aboutBy {
		t := f.find(titleID)
		if t == nil {
			continue
		}
		for _, c := range a.Cast {
			if c.Name != name {
				continue
			}
			credit := personCredit{Title: f.summary(t), Character: c.Character}
			for _, rt := range a.Ratings {
				if rt.Source == "tmdb" && rt.Votes != nil && *rt.Votes >= 100 {
					score := rt.Score
					credit.Score = &score
				}
			}
			out.Credits = append(out.Credits, credit)
			break
		}
	}
	slices.SortFunc(out.Credits, func(a, b personCredit) int {
		return cmp.Or(cmp.Compare(scoreOf(b), scoreOf(a)), cmp.Compare(a.Title.ID, b.Title.ID))
	})
	write(w, http.StatusOK, out)
}

func scoreOf(c personCredit) float64 {
	if c.Score == nil {
		return -1
	}
	return *c.Score
}
