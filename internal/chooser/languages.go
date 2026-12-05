package chooser

import (
	"fmt"
	"regexp"
	"slices"
	"strings"

	"github.com/davepintodev/marquee/internal/aiostreams"
	"github.com/davepintodev/marquee/internal/config"
)

// languageWords maps a lower-case word, as AIOStreams spells a language or
// a release name abbreviates it, to its code. Two-letter words are left out
// on purpose: "it", "es" and "de" are as often something else.
var languageWords = map[string]string{
	"english": "en", "eng": "en",
	"spanish": "es", "spa": "es", "esp": "es", "castellano": "es",
	"latino": "es-419", "latam": "es-419",
	"french": "fr", "truefrench": "fr", "vff": "fr", "vfq": "fr", "vfi": "fr", "fre": "fr", "fra": "fr",
	"german": "de", "ger": "de", "deu": "de",
	"italian": "it", "ita": "it",
	"portuguese": "pt", "por": "pt",
	"russian": "ru", "rus": "ru",
	"japanese": "ja", "jpn": "ja",
	"korean": "ko", "kor": "ko",
	"chinese": "zh", "zho": "zh", "mandarin": "zh", "cantonese": "zh",
	"hindi": "hi", "hin": "hi",
	"dutch": "nl", "polish": "pl", "turkish": "tr", "arabic": "ar", "swedish": "sv",
	"norwegian": "no", "danish": "da", "finnish": "fi", "czech": "cs", "hungarian": "hu",
	"ukrainian": "uk", "greek": "el", "hebrew": "he", "thai": "th", "vietnamese": "vi",
	"indonesian": "id", "tamil": "ta", "telugu": "te", "romanian": "ro", "bulgarian": "bg",
	"bengali": "bn", "punjabi": "pa", "marathi": "mr", "gujarati": "gu", "kannada": "kn", "malayalam": "ml",
	"persian": "fa", "lithuanian": "lt", "latvian": "lv", "estonian": "et", "slovak": "sk", "serbian": "sr",
	"croatian": "hr", "slovenian": "sl", "malay": "ms",
}

var languageNames = map[string]string{
	"en": "English", "es": "Spanish", "es-419": "Latin American Spanish", "fr": "French", "de": "German",
	"it": "Italian", "pt": "Portuguese", "ru": "Russian", "ja": "Japanese", "ko": "Korean", "zh": "Chinese",
	"hi": "Hindi", "nl": "Dutch", "pl": "Polish", "tr": "Turkish", "ar": "Arabic", "sv": "Swedish",
	"no": "Norwegian", "da": "Danish", "fi": "Finnish", "cs": "Czech", "hu": "Hungarian", "uk": "Ukrainian",
	"el": "Greek", "he": "Hebrew", "th": "Thai", "vi": "Vietnamese", "id": "Indonesian", "ta": "Tamil",
	"te": "Telugu", "ro": "Romanian", "bg": "Bulgarian", "bn": "Bengali", "pa": "Punjabi", "mr": "Marathi",
	"gu": "Gujarati", "kn": "Kannada", "ml": "Malayalam", "fa": "Persian", "lt": "Lithuanian", "lv": "Latvian",
	"et": "Estonian", "sk": "Slovak", "sr": "Serbian", "hr": "Croatian", "sl": "Slovenian", "ms": "Malay",
}

func languageName(code string) string {
	if n, ok := languageNames[code]; ok {
		return n
	}
	return code
}

func languageList(codes []string) string {
	names := make([]string, len(codes))
	for i, c := range codes {
		names[i] = languageName(c)
	}
	return strings.Join(names, " or ")
}

// A title may be a language word ("The Italian Job"), so words are only read
// after the first thing that ends a title.
var titleEnd = regexp.MustCompile(`(?:^|[^a-z0-9])(?:(?:19|20)\d\d|s\d{1,2}(?:e\d{1,3})?|\d{3,4}p|[24]k|uhd)(?:$|[^a-z0-9])`)

func nameTokens(name string) []string {
	name = strings.ToLower(name)
	if loc := titleEnd.FindStringIndex(name); loc != nil {
		name = name[loc[0]:]
	}
	return strings.FieldsFunc(name, func(r rune) bool { return (r < 'a' || r > 'z') && (r < '0' || r > '9') })
}

func isSubWord(t string) bool {
	switch t {
	case "sub", "subs", "subbed", "subtitle", "subtitles":
		return true
	}
	return false
}

// languageAt is the language a token names; inSubs also allows the
// two-letter codes, which only a neighbouring "subs" makes certain.
func languageAt(t string, inSubs bool) (string, bool) {
	if c, ok := languageWords[t]; ok {
		return c, true
	}
	if inSubs {
		if c, ok := config.NormalizeLanguage(t); ok && len(t) == 2 {
			return c, true
		}
	}
	return "", false
}

// readName splits what a name says into audio languages, "multi" without
// languages, and subtitle languages: a language next to "subs" is a subtitle,
// never audio, and "Multi-Subs" or a bare "Subs" says nothing.
func readName(name string) (audio []string, multi bool, subs []string) {
	toks := nameTokens(name)
	isSub := make([]bool, len(toks))
	add := func(dst *[]string, c string) {
		if !slices.Contains(*dst, c) {
			*dst = append(*dst, c)
		}
	}
	for i, t := range toks {
		switch {
		case t == "esub" || t == "esubs":
			add(&subs, "en")
			isSub[i] = true
		case t == "vostfr":
			add(&subs, "fr")
			isSub[i] = true
		case isSubWord(t):
			isSub[i] = true
			for j := i + 1; j < len(toks); j++ {
				c, ok := languageAt(toks[j], true)
				if !ok {
					break
				}
				add(&subs, c)
				isSub[j] = true
			}
			for j := i - 1; j >= 0 && !isSub[j]; j-- {
				c, ok := languageAt(toks[j], false)
				if !ok {
					break
				}
				add(&subs, c)
				isSub[j] = true
			}
		}
	}
	for i, t := range toks {
		if isSub[i] {
			continue
		}
		if c, ok := languageWords[t]; ok {
			add(&audio, c)
			continue
		}
		switch t {
		case "multi", "dual":
			multi = multi || i+1 >= len(toks) || !isSubWord(toks[i+1])
		case "dl":
			multi = multi || i == 0 || !slices.Contains([]string{"web", "hd", "uhd", "bd", "tv"}, toks[i-1])
		}
	}
	return audio, multi, subs
}

// parsedLanguage is the code for a language as AIOStreams spells it: an
// English name, optionally with a region in brackets ("Portuguese (Brazil)").
func parsedLanguage(l string) (string, bool) {
	l = strings.ToLower(strings.TrimSpace(l))
	if l == "portuguese (brazil)" {
		return "pt-BR", true
	}
	if c, ok := languageWords[l]; ok {
		return c, true
	}
	if base, _, ok := strings.Cut(l, " ("); ok {
		c, ok := languageWords[base]
		return c, ok
	}
	return config.NormalizeLanguage(l)
}

func sameLanguage(a, b string) bool {
	return config.LanguageMatches(strings.SplitN(a, "-", 2)[0], b)
}

// trackLanguages are the languages of the tracks that count, whether the
// probe read them all, and the languages only tracks that do not count
// carry. Only a probe that read every counting track is the whole truth
// about the file: one counting track without a language could be any
// language, so the release is left to its name and the title's original
// language, and AIOStreams' flat list, which it derives from the tracks,
// loses the languages the probe showed do not count; the name keeps them,
// since a labelled commentary is evidence for the name, not against it.
func trackLanguages(tracks []aiostreams.MediaTrack, counts func(aiostreams.MediaTrack) bool) (langs []string, read bool, notCounting []string) {
	allRead := true
	var others []string
	for _, t := range tracks {
		c, ok := parsedLanguage(t.Lang)
		switch {
		case !ok:
			allRead = allRead && !counts(t)
		case counts(t):
			read = true
			if !slices.Contains(langs, c) {
				langs = append(langs, c)
			}
		default:
			read = true
			others = append(others, c)
		}
	}
	for _, c := range others {
		if !slices.Contains(langs, c) && !slices.Contains(notCounting, c) {
			notCounting = append(notCounting, c)
		}
	}
	if !allRead {
		return nil, false, notCounting
	}
	return langs, read, notCounting
}

func without(langs, drop []string) []string {
	return slices.DeleteFunc(langs, func(c string) bool {
		return slices.ContainsFunc(drop, func(d string) bool { return sameLanguage(d, c) })
	})
}

// audioLanguages are the audio languages a release is known to carry,
// whether it also says it has several (Multi, Dual Audio) without naming
// them, and whether they come from probed tracks. A commentary track is not
// the film's audio. Without tracks, AIOStreams' parse can list a language
// the name only gives as a subtitle (SUBS.SPA), so a parsed language the
// name puts next to Subs is not audio.
func audioLanguages(s aiostreams.Stream) (langs []string, multi, probed bool) {
	var notCounting []string
	if p := s.ParsedFile; p != nil {
		var tracks []string
		var read bool
		if tracks, read, notCounting = trackLanguages(p.AudioTracks, func(t aiostreams.MediaTrack) bool { return !t.Commentary }); read {
			return tracks, false, true
		}
	}
	var nameSubs []string
	var named [][]string
	for _, n := range []string{s.Filename, s.FolderName} {
		a, m, subs := readName(n)
		named = append(named, a)
		nameSubs = append(nameSubs, subs...)
		multi = multi || m
	}
	add := func(c string) {
		if !slices.Contains(langs, c) {
			langs = append(langs, c)
		}
	}
	if p := s.ParsedFile; p != nil {
		for _, l := range p.Languages {
			if v := strings.ToLower(strings.TrimSpace(l)); v == "multi" || v == "dual audio" {
				multi = true
			} else if c, ok := parsedLanguage(l); ok && !slices.ContainsFunc(nameSubs, func(sc string) bool { return sameLanguage(c, sc) }) {
				add(c)
			}
		}
	}
	langs = without(langs, notCounting)
	for _, a := range named {
		for _, c := range a {
			add(c)
		}
	}
	return langs, multi, false
}

// subtitleLanguages are the languages a release has full subtitles in; a
// forced track only covers foreign-language lines.
func subtitleLanguages(s aiostreams.Stream) []string {
	var notCounting []string
	if p := s.ParsedFile; p != nil {
		var tracks []string
		var read bool
		if tracks, read, notCounting = trackLanguages(p.SubtitleTracks, func(t aiostreams.MediaTrack) bool { return !t.Forced }); read {
			return tracks
		}
	}
	var out []string
	add := func(c string) {
		if !slices.Contains(out, c) {
			out = append(out, c)
		}
	}
	if p := s.ParsedFile; p != nil {
		for _, l := range p.Subtitles {
			if c, ok := parsedLanguage(l); ok {
				add(c)
			}
		}
	}
	out = without(out, notCounting)
	for _, n := range []string{s.Filename, s.FolderName} {
		_, _, subs := readName(n)
		for _, c := range subs {
			add(c)
		}
	}
	return out
}

func subtitleRank(s aiostreams.Stream, p config.Profile) int {
	if len(p.SubtitleLanguages) == 0 {
		return 0
	}
	i := config.LanguageIndex(p.SubtitleLanguages, subtitleLanguages(s))
	if i < 0 {
		return 0
	}
	return len(p.SubtitleLanguages) - i
}

// audioRefuses says why a release's audio is not one the profile wants.
// A release that names no language is taken to be in the title's original
// language, and a Multi release is taken to keep it; while the original
// language is not known there is nothing to judge by, and the release stays.
func audioRefuses(s aiostreams.Stream, p config.Profile, original string) (Reason, string) {
	want := p.AudioLanguageList()
	langs, multi, probed := audioLanguages(s)
	if config.LanguageIndex(want, langs) >= 0 {
		return "", ""
	}
	if probed && len(langs) == 0 {
		return AudioLanguage, fmt.Sprintf("audio language: only commentary tracks, but this profile wants %s", languageList(want))
	}
	origin := []string{}
	if original == "cn" {
		// TMDB's own code for Cantonese, which is not ISO 639-1.
		original = "zh"
	}
	if original != "" && original != "xx" {
		origin = []string{original}
	}
	originalWanted := config.LanguageIndex(want, origin) >= 0
	switch {
	case (multi || len(langs) == 0) && (len(origin) == 0 || originalWanted):
		return "", ""
	case len(langs) > 0:
		return AudioLanguage, fmt.Sprintf("audio language: %s, but this profile wants %s", languageList(langs), languageList(want))
	}
	return AudioLanguageUnknown, fmt.Sprintf("audio language unknown: the release names none, so it is taken to be in the title's original language, %s, which this profile does not want (it wants %s)", languageList(origin), languageList(want))
}

// NeedsOriginalLanguage reports whether judging these releases needs the
// title's original language: some release names no audio language or only
// says Multi.
func NeedsOriginalLanguage(releases []aiostreams.Stream) bool {
	return slices.ContainsFunc(releases, func(s aiostreams.Stream) bool {
		langs, multi, probed := audioLanguages(s)
		return !probed && (multi || len(langs) == 0)
	})
}
