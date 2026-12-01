package config

import (
	"fmt"
	"slices"
	"strings"
)

// DefaultAudioLanguage is what a profile without audio_languages requires.
const DefaultAudioLanguage = "en"

// iso6391 is every ISO 639-1 language code.
const iso6391 = "aa ab ae af ak am an ar as av ay az ba be bg bh bi bm bn bo br bs ca ce ch co cr cs cu cv cy da de dv dz ee el en eo es et eu fa ff fi fj fo fr fy ga gd gl gn gu gv ha he hi ho hr ht hu hy hz ia id ie ig ii ik io is it iu ja jv ka kg ki kj kk kl km kn ko kr ks ku kv kw ky la lb lg li ln lo lt lu lv mg mh mi mk ml mn mr ms mt my na nb nd ne ng nl nn no nr nv ny oc oj om or os pa pi pl ps pt qu rm rn ro ru rw sa sc sd se sg si sk sl sm sn so sq sr ss st su sv sw ta te tg th ti tk tl tn to tr ts tt tw ty ug uk ur uz ve vi vo wa wo xh yi yo za zh zu"

var languageCodes = strings.Fields(iso6391)

// AudioLanguageList is the languages a release's audio must include one
// of: the profile's audio_languages, or English when it sets none.
func (p Profile) AudioLanguageList() []string {
	if len(p.AudioLanguages) == 0 {
		return []string{DefaultAudioLanguage}
	}
	return p.AudioLanguages
}

// NormalizeLanguage returns code in its canonical form, a lower-case ISO
// 639-1 code with an optional upper-case region ("es", "es-MX", "es-419"),
// and false when code is not one.
func NormalizeLanguage(code string) (string, bool) {
	base, region, hasRegion := strings.Cut(strings.TrimSpace(code), "-")
	base = strings.ToLower(base)
	if !slices.Contains(languageCodes, base) {
		return "", false
	}
	if !hasRegion {
		return base, true
	}
	region = strings.ToUpper(region)
	switch {
	case len(region) == 2 && isLetters(region):
	case len(region) == 3 && isDigits(region):
	default:
		return "", false
	}
	return base + "-" + region, true
}

func isLetters(s string) bool {
	return !strings.ContainsFunc(s, func(r rune) bool { return r < 'A' || r > 'Z' })
}

func isDigits(s string) bool {
	return !strings.ContainsFunc(s, func(r rune) bool { return r < '0' || r > '9' })
}

// LanguageMatches reports whether a language a profile asks for is one a
// release has. A code without a region asks for the language in any
// region; one with a region asks for exactly that.
func LanguageMatches(want, have string) bool {
	if want == have {
		return true
	}
	base, _, hasRegion := strings.Cut(want, "-")
	if hasRegion {
		return false
	}
	haveBase, _, _ := strings.Cut(have, "-")
	return haveBase == base
}

// LanguageIndex is the position in wants of the first language that
// LanguageMatches any of have, or -1.
func LanguageIndex(wants, have []string) int {
	for i, w := range wants {
		if slices.ContainsFunc(have, func(h string) bool { return LanguageMatches(w, h) }) {
			return i
		}
	}
	return -1
}

func normalizeLanguages(name, field string, in []string) ([]string, error) {
	if in == nil {
		return nil, nil
	}
	out := make([]string, 0, len(in))
	for _, c := range in {
		n, ok := NormalizeLanguage(c)
		if !ok {
			return nil, fmt.Errorf("profiles.%s.%s: unknown language %q (an ISO 639-1 code such as en or es, with an optional region such as es-419 or pt-BR)", name, field, c)
		}
		if !slices.Contains(out, n) {
			out = append(out, n)
		}
	}
	return out, nil
}
