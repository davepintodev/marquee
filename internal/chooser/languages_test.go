package chooser_test

import (
	"slices"
	"strings"
	"testing"

	"github.com/davepintodev/marquee/internal/aiostreams"
	"github.com/davepintodev/marquee/internal/chooser"
	"github.com/davepintodev/marquee/internal/config"
)

func langs(l ...string) opt     { return func(s *aiostreams.Stream) { s.ParsedFile.Languages = l } }
func subtitled(l ...string) opt { return func(s *aiostreams.Stream) { s.ParsedFile.Subtitles = l } }
func tier(q string) opt         { return func(s *aiostreams.Stream) { s.ParsedFile.Quality = q } }

func lang(audio, subs []string) config.Profile {
	p := anyProfile
	p.AudioLanguages, p.SubtitleLanguages = audio, subs
	return p
}

func movieIn(p config.Profile, original string) chooser.Context {
	return chooser.Context{Kind: "movie", Now: now, Profile: p, OriginalLanguage: original}
}

func TestAProfileWithoutLanguagesChoosesAsBeforeForAnEnglishTitle(t *testing.T) {
	t.Parallel()
	in := []aiostreams.Stream{
		rel("Film.2021.1080p.WEB-DL.mkv", 2000*mb),
		rel("Film.2021.1080p.WEB-DL.x264.mkv", 2000*mb),
	}
	for _, original := range []string{"en", ""} {
		got := chooser.Choose(in, movieIn(anyProfile, original))
		if want := []string{in[0].Filename, in[1].Filename}; !slices.Equal(names(got.Candidates), want) || len(got.Dropped) != 0 {
			t.Errorf("original %q: %v, dropped %v", original, names(got.Candidates), got.Dropped)
		}
	}
}

func TestASpanishDubIsDroppedForEnglishAudioAndTheEnglishReleaseIsChosen(t *testing.T) {
	t.Parallel()
	dub := rel("Film.2021.1080p.WEB-DL.mkv", 2000*mb, langs("Spanish"))
	english := rel("Film.2021.1080p.WEB-DL.x264.mkv", 2000*mb, langs("English"))
	for _, p := range []config.Profile{anyProfile, lang([]string{"en"}, nil)} {
		got := chooser.Choose([]aiostreams.Stream{dub, english}, movieIn(p, "en"))
		if !slices.Equal(names(got.Candidates), []string{english.Filename}) {
			t.Fatalf("candidates = %v", names(got.Candidates))
		}
		if len(got.Dropped) != 1 || got.Dropped[0].Reason != chooser.AudioLanguage || !strings.HasPrefix(got.Dropped[0].Message, "audio language: Spanish") {
			t.Errorf("dropped = %+v", got.Dropped)
		}
	}
}

func TestADubNamedOnlyInTheFileNameIsDroppedToo(t *testing.T) {
	t.Parallel()
	for _, name := range []string{
		"Film.2021.LATINO.1080p.WEB-DL.mkv",
		"Film.2021.1080p.SPANISH.WEB-DL.mkv",
		"Film.2021.GERMAN.1080p.BluRay.mkv",
		"Film.2021.1080p.TRUEFRENCH.mkv",
		"Film.2021.iTALiAN.1080p.mkv",
	} {
		got := chooser.Choose([]aiostreams.Stream{rel(name, 2000*mb)}, movieIn(anyProfile, "en"))
		if len(got.Candidates) != 0 || len(got.Dropped) != 1 || got.Dropped[0].Reason != chooser.AudioLanguage {
			t.Errorf("%s: %+v", name, got)
		}
	}
}

func TestAReleaseWithEnglishAndSpanishAudioPasses(t *testing.T) {
	t.Parallel()
	for name, s := range map[string]aiostreams.Stream{
		"parsed languages": rel("Film.2021.1080p.mkv", 2000*mb, langs("Spanish", "English")),
		"names":            rel("Film.2021.ENG.SPA.1080p.mkv", 2000*mb),
		"multi and spa":    rel("Film.2021.MULTi.SPA.1080p.mkv", 2000*mb),
		"parsed multi":     rel("Film.2021.1080p.mkv", 2000*mb, langs("Multi")),
		"dual audio":       rel("Film.2021.1080p.mkv", 2000*mb, langs("Dual Audio", "Latino")),
		"german dual":      rel("Film.2021.GERMAN.DL.1080p.mkv", 2000*mb),
	} {
		got := chooser.Choose([]aiostreams.Stream{s}, movieIn(lang([]string{"en"}, nil), "en"))
		if len(got.Candidates) != 1 {
			t.Errorf("%s: %+v", name, got.Dropped)
		}
	}
}

func TestAWebDLIsNotADualLanguageRelease(t *testing.T) {
	t.Parallel()
	s := rel("Film.2021.GERMAN.1080p.WEB-DL.mkv", 2000*mb)
	got := chooser.Choose([]aiostreams.Stream{s}, movieIn(anyProfile, "en"))
	if len(got.Dropped) != 1 || got.Dropped[0].Reason != chooser.AudioLanguage {
		t.Errorf("%+v", got)
	}
}

func TestALanguageWordInTheTitleIsNotTheAudioLanguage(t *testing.T) {
	t.Parallel()
	for _, name := range []string{"The.Italian.Job.2003.1080p.BluRay.mkv", "The.Spanish.Princess.S01E01.1080p.mkv"} {
		got := chooser.Choose([]aiostreams.Stream{rel(name, 2000*mb, parsed([]int{1}, []int{1}))}, movieIn(anyProfile, "en"))
		if len(got.Candidates) != 1 {
			t.Errorf("%s: %+v", name, got.Dropped)
		}
	}
}

func TestAnUnreadableAudioLanguageIsTheTitlesOriginalLanguage(t *testing.T) {
	t.Parallel()
	s := rel("Film.2021.1080p.WEB-DL.mkv", 2000*mb)
	got := chooser.Choose([]aiostreams.Stream{s}, movieIn(lang([]string{"en"}, nil), "en"))
	if len(got.Candidates) != 1 {
		t.Errorf("an English original passes: %+v", got.Dropped)
	}
	got = chooser.Choose([]aiostreams.Stream{s}, movieIn(lang([]string{"en"}, nil), "ja"))
	if len(got.Candidates) != 0 || len(got.Dropped) != 1 || got.Dropped[0].Reason != chooser.AudioLanguageUnknown {
		t.Fatalf("a Japanese original is dropped as unknown: %+v", got)
	}
	if m := got.Dropped[0].Message; !strings.HasPrefix(m, "audio language unknown") || !strings.Contains(m, "Japanese") {
		t.Errorf("message = %q", m)
	}
	got = chooser.Choose([]aiostreams.Stream{s}, movieIn(lang([]string{"ja", "en"}, nil), "ja"))
	if len(got.Candidates) != 1 {
		t.Errorf("a profile that wants the original passes: %+v", got.Dropped)
	}
	got = chooser.Choose([]aiostreams.Stream{s}, movieIn(lang([]string{"en"}, nil), ""))
	if len(got.Candidates) != 1 {
		t.Errorf("an unknown original has nothing to judge by: %+v", got.Dropped)
	}
}

func TestAMultiReleaseKeepsTheOriginalLanguage(t *testing.T) {
	t.Parallel()
	s := rel("Film.2021.MULTi.1080p.WEB.mkv", 2000*mb)
	if got := chooser.Choose([]aiostreams.Stream{s}, movieIn(lang([]string{"ja"}, nil), "ja")); len(got.Candidates) != 1 {
		t.Errorf("multi with the original wanted passes: %+v", got.Dropped)
	}
	got := chooser.Choose([]aiostreams.Stream{s}, movieIn(lang([]string{"en"}, nil), "ja"))
	if len(got.Dropped) != 1 || got.Dropped[0].Reason != chooser.AudioLanguageUnknown {
		t.Errorf("multi without the original wanted is unknown: %+v", got)
	}
}

func TestARegionlessWantMatchesAnyRegion(t *testing.T) {
	t.Parallel()
	s := rel("Film.2021.LATINO.1080p.mkv", 2000*mb)
	if got := chooser.Choose([]aiostreams.Stream{s}, movieIn(lang([]string{"es"}, nil), "en")); len(got.Candidates) != 1 {
		t.Errorf("es wants Latino: %+v", got.Dropped)
	}
	if got := chooser.Choose([]aiostreams.Stream{s}, movieIn(lang([]string{"es-ES"}, nil), "en")); len(got.Candidates) != 0 {
		t.Error("es-ES must not take Latino")
	}
}

func TestPreferredSubtitlesBreakTiesWithinATierButNeverBeatAHigherTier(t *testing.T) {
	t.Parallel()
	p := lang(nil, []string{"es-419", "es"})
	plain := rel("Show.S01E01.1080p.WEB-DL.AMZN.mkv", 900*mb, parsed([]int{1}, []int{1}))
	subbed := rel("Show.S01E01.1080p.WEB-DL.ATVP.SUBS.SPA.mkv", 900*mb, parsed([]int{1}, []int{1}))
	ctx := chooser.Context{Kind: "series", Season: 1, Episode: 1, Now: now, Profile: p, OriginalLanguage: "en"}

	got := chooser.Choose([]aiostreams.Stream{plain, subbed}, ctx)
	if !slices.Equal(names(got.Candidates), []string{subbed.Filename, plain.Filename}) {
		t.Errorf("same tier: %v", names(got.Candidates))
	}
	if len(got.Dropped) != 0 {
		t.Errorf("a missing subtitle is never a rejection: %+v", got.Dropped)
	}

	p.Qualities = []string{"WEBDL-2160p", "WEBDL-1080p"}
	ctx.Profile = p
	higher := rel("Show.S01E01.2160p.WEB-DL.mkv", 3000*mb, parsed([]int{1}, []int{1}), res("2160p"), tier("WEB-DL"))
	subbed.ParsedFile.Quality, plain.ParsedFile.Quality = "WEB-DL", "WEB-DL"
	got = chooser.Choose([]aiostreams.Stream{subbed, higher}, ctx)
	if !slices.Equal(names(got.Candidates), []string{higher.Filename, subbed.Filename}) {
		t.Errorf("a higher tier still wins: %v", names(got.Candidates))
	}
}

func TestAPreferredSubtitleOutranksAPreferTagAndTheFirstListedLanguageWins(t *testing.T) {
	t.Parallel()
	p := lang(nil, []string{"es-419", "fr"})
	p.Prefer = []string{config.TagDV}
	dv := rel("Film.2021.1080p.WEB-DL.DV.mkv", 2000*mb)
	french := rel("Film.2021.1080p.WEB-DL.SUBS.FR.mkv", 2000*mb)
	latino := rel("Film.2021.1080p.WEB-DL.Subs.Latino.mkv", 2000*mb)
	got := chooser.Choose([]aiostreams.Stream{dv, french, latino}, movieIn(p, "en"))
	if want := []string{latino.Filename, french.Filename, dv.Filename}; !slices.Equal(names(got.Candidates), want) {
		t.Errorf("order = %v, want %v", names(got.Candidates), want)
	}
}

func TestSubtitleLanguagesAreOnlyReadFromWhatAReleaseSays(t *testing.T) {
	t.Parallel()
	p := lang(nil, []string{"es"})
	for name, wantFirst := range map[string]bool{
		"Film.2021.1080p.SUBS.SPA.mkv":       true,
		"Film.2021.1080p.Spanish.Subs.mkv":   true,
		"Film.2021.1080p.Subs.ENG.SPA.mkv":   true,
		"Film.2021.1080p.Subs.es.mkv":        true,
		"Film.2021.1080p.MULTi.SUBS.mkv":     false,
		"Film.2021.1080p.ESub.mkv":           false,
		"Film.2021.1080p.SUBS.mkv":           false,
		"Film.2021.1080p.mkv":                false,
		"Film.2021.1080p.SPA.ENG.mkv":        false,
		"Film.2021.1080p.MULTi.SPA.mkv":      false,
		"Film.2021.1080p.VOSTFR.mkv":         false,
		"Film.2021.1080p.Subbed.Spanish.mkv": true,
	} {
		other := rel("Other.2021.1080p.mkv", 2000*mb)
		got := chooser.Choose([]aiostreams.Stream{other, rel(name, 2000*mb)}, movieIn(p, "en"))
		if len(got.Candidates) != 2 {
			t.Fatalf("%s: %+v", name, got.Dropped)
		}
		if first := got.Candidates[0].Stream.Filename == name; first != wantFirst {
			t.Errorf("%s: ranked first = %v, want %v", name, first, wantFirst)
		}
	}
}

func TestASubtitleLanguageIsNeverTakenForAudio(t *testing.T) {
	t.Parallel()
	s := rel("Film.2021.1080p.SUBS.SPA.mkv", 2000*mb)
	got := chooser.Choose([]aiostreams.Stream{s}, movieIn(lang([]string{"en"}, nil), "en"))
	if len(got.Candidates) != 1 {
		t.Errorf("Spanish subtitles are not a Spanish dub: %+v", got.Dropped)
	}
}

func TestSeasonPacksFaceTheAudioRuleAndRankBySubtitles(t *testing.T) {
	t.Parallel()
	p := lang([]string{"en"}, []string{"es"})
	dub := rel("Show.S01.GERMAN.1080p.mkv", 9000*mb, parsed([]int{1}, []int{}), hash("aa"))
	plain := rel("Show.S01.1080p.AMZN.mkv", 9000*mb, parsed([]int{1}, []int{}), hash("bb"))
	subbed := rel("Show.S01.1080p.ATVP.SUBS.SPA.mkv", 9000*mb, parsed([]int{1}, []int{}), hash("cc"))
	got := chooser.Packs([]aiostreams.Stream{dub, plain, subbed}, chooser.Context{Kind: "series", Season: 1, Now: now, Profile: p, OriginalLanguage: "en"})
	if want := []string{subbed.Filename, plain.Filename}; !slices.Equal(names(got), want) {
		t.Errorf("packs = %v, want %v", names(got), want)
	}
}

func TestAParsedLanguageNextToSubsIsASubtitleNotTheAudio(t *testing.T) {
	t.Parallel()
	p := lang([]string{"en"}, []string{"es"})
	subbed := rel("Show.S01E01.1080p.ATVP.WEB-DL.SUBS.SPA.mkv", 900*mb, parsed([]int{1}, []int{1}), langs("Spanish"))
	plain := rel("Show.S01E01.1080p.AMZN.WEB-DL.mkv", 900*mb, parsed([]int{1}, []int{1}), langs("English"))
	ctx := chooser.Context{Kind: "series", Season: 1, Episode: 1, Now: now, Profile: p, OriginalLanguage: "en"}
	got := chooser.Choose([]aiostreams.Stream{plain, subbed}, ctx)
	if !slices.Equal(names(got.Candidates), []string{subbed.Filename, plain.Filename}) || len(got.Dropped) != 0 {
		t.Errorf("candidates %v, dropped %+v", names(got.Candidates), got.Dropped)
	}
	got = chooser.Choose([]aiostreams.Stream{subbed}, chooser.Context{Kind: "series", Season: 1, Episode: 1, Now: now, Profile: lang([]string{"es"}, nil), OriginalLanguage: "en"})
	if len(got.Dropped) != 1 || got.Dropped[0].Reason != chooser.AudioLanguageUnknown {
		t.Errorf("with its Spanish not counted as audio the release is judged by its original language: %+v", got)
	}
}

func TestParsedSubtitleLanguagesRankLikeNamedOnes(t *testing.T) {
	t.Parallel()
	p := lang(nil, []string{"es-419", "es"})
	none := rel("Film.2021.1080p.WEB-DL.AMZN.mkv", 2000*mb, subtitled("English", "French"))
	spanish := rel("Film.2021.1080p.WEB-DL.NF.mkv", 2000*mb, subtitled("English", "Spanish"))
	latino := rel("Film.2021.1080p.WEB-DL.ATVP.mkv", 2000*mb, subtitled("English", "Latino"))
	got := chooser.Choose([]aiostreams.Stream{none, spanish, latino}, movieIn(p, "en"))
	if want := []string{latino.Filename, spanish.Filename, none.Filename}; !slices.Equal(names(got.Candidates), want) {
		t.Errorf("order = %v, want %v", names(got.Candidates), want)
	}
	br := rel("Film.2021.1080p.WEB-DL.mkv", 2000*mb, subtitled("Portuguese (Brazil)"))
	other := rel("Film.2021.1080p.WEB-DL.x264.mkv", 2000*mb)
	got = chooser.Choose([]aiostreams.Stream{other, br}, movieIn(lang(nil, []string{"pt-BR"}), "en"))
	if got.Candidates[0].Stream.Filename != br.Filename {
		t.Errorf("a regional name is read: %v", names(got.Candidates))
	}
}

func TestTMDBsCnIsChinese(t *testing.T) {
	t.Parallel()
	s := rel("Film.2021.1080p.WEB-DL.mkv", 2000*mb)
	got := chooser.Choose([]aiostreams.Stream{s}, movieIn(lang([]string{"zh"}, nil), "cn"))
	if len(got.Candidates) != 1 {
		t.Errorf("a Cantonese original is wanted by zh: %+v", got.Dropped)
	}
}

func audioTracks(tr ...aiostreams.MediaTrack) opt {
	return func(s *aiostreams.Stream) { s.ParsedFile.AudioTracks = tr }
}

func subtitleTracks(tr ...aiostreams.MediaTrack) opt {
	return func(s *aiostreams.Stream) { s.ParsedFile.SubtitleTracks = tr }
}

func TestACommentaryTrackDoesNotMeetTheAudioRequirement(t *testing.T) {
	t.Parallel()
	p := lang([]string{"en"}, nil)
	for name, s := range map[string]aiostreams.Stream{
		"dub with commentary": rel("Film.2021.1080p.WEB-DL.mkv", 2000*mb, langs("English", "Spanish"), audioTracks(
			aiostreams.MediaTrack{Lang: "Spanish", Dub: true},
			aiostreams.MediaTrack{Lang: "English", Commentary: true},
		)),
		"commentary only": rel("Film.2021.1080p.WEB-DL.mkv", 2000*mb, langs("English"), audioTracks(
			aiostreams.MediaTrack{Lang: "English", Commentary: true},
		)),
	} {
		got := chooser.Choose([]aiostreams.Stream{s}, movieIn(p, "en"))
		if len(got.Candidates) != 0 || len(got.Dropped) != 1 || got.Dropped[0].Reason != chooser.AudioLanguage {
			t.Errorf("%s: candidates %v, dropped %+v", name, names(got.Candidates), got.Dropped)
		}
	}
}

func TestAudioTracksOverrideWhatTheNameSays(t *testing.T) {
	t.Parallel()
	p := lang([]string{"en"}, nil)
	s := rel("Film.2021.SPANISH.1080p.WEB-DL.mkv", 2000*mb, langs("Spanish"), audioTracks(
		aiostreams.MediaTrack{Lang: "Spanish"}, aiostreams.MediaTrack{Lang: "English", Original: true},
	))
	if got := chooser.Choose([]aiostreams.Stream{s}, movieIn(p, "en")); len(got.Candidates) != 1 {
		t.Errorf("a probed English track meets the requirement: %+v", got.Dropped)
	}
	unread := rel("Film.2021.SPANISH.1080p.WEB-DL.mkv", 2000*mb, audioTracks(aiostreams.MediaTrack{Codec: "aac"}))
	if got := chooser.Choose([]aiostreams.Stream{unread}, movieIn(p, "en")); len(got.Dropped) != 1 || got.Dropped[0].Reason != chooser.AudioLanguage {
		t.Errorf("tracks without a language fall back to the name: %+v", got)
	}
}

func TestASpanishSubtitleTrackRanksHigher(t *testing.T) {
	t.Parallel()
	p := lang(nil, []string{"es"})
	plain := rel("Film.2021.1080p.WEB-DL.mkv", 2000*mb, subtitleTracks(aiostreams.MediaTrack{Lang: "English"}))
	spanish := rel("Film.2021.1080p.WEB-DL.x264.mkv", 2000*mb, subtitleTracks(
		aiostreams.MediaTrack{Lang: "English"}, aiostreams.MediaTrack{Lang: "Spanish"},
	))
	got := chooser.Choose([]aiostreams.Stream{plain, spanish}, movieIn(p, "en"))
	if want := []string{spanish.Filename, plain.Filename}; !slices.Equal(names(got.Candidates), want) {
		t.Errorf("order = %v, want %v", names(got.Candidates), want)
	}
}

func TestSubtitleTracksOverrideTheFlatListAndForcedOnesDoNotCount(t *testing.T) {
	t.Parallel()
	p := lang(nil, []string{"es"})
	other := rel("Other.2021.1080p.mkv", 2000*mb)
	for name, s := range map[string]aiostreams.Stream{
		"forced only": rel("Film.2021.1080p.mkv", 2000*mb, subtitleTracks(aiostreams.MediaTrack{Lang: "Spanish", Forced: true})),
		"flat list says Spanish, tracks do not": rel("Film.2021.1080p.mkv", 2000*mb, subtitled("Spanish"),
			subtitleTracks(aiostreams.MediaTrack{Lang: "English"})),
	} {
		got := chooser.Choose([]aiostreams.Stream{other, s}, movieIn(p, "en"))
		if got.Candidates[0].Stream.Filename != other.Filename {
			t.Errorf("%s: %v", name, names(got.Candidates))
		}
	}
}

func TestAnUnreadMainTrackLeavesTheReleaseToTheOldReading(t *testing.T) {
	t.Parallel()
	p := lang([]string{"en"}, nil)
	for name, s := range map[string]aiostreams.Stream{
		"unlabelled main, English commentary": rel("Film.2021.1080p.WEB-DL.mkv", 2000*mb, audioTracks(
			aiostreams.MediaTrack{Index: 1}, aiostreams.MediaTrack{Index: 2, Lang: "English", Commentary: true},
		)),
		"unlabelled main, Spanish dub": rel("Film.2021.1080p.WEB-DL.mkv", 2000*mb, audioTracks(
			aiostreams.MediaTrack{Index: 1}, aiostreams.MediaTrack{Index: 2, Lang: "Spanish", Dub: true},
		)),
		"Unknown main, English commentary": rel("Film.2021.1080p.WEB-DL.mkv", 2000*mb, audioTracks(
			aiostreams.MediaTrack{Index: 1, Lang: "Unknown"}, aiostreams.MediaTrack{Index: 2, Lang: "English", Commentary: true},
		)),
	} {
		got := chooser.Choose([]aiostreams.Stream{s}, movieIn(p, "en"))
		if len(got.Candidates) != 1 {
			t.Errorf("%s: taken to be in the original language, so kept: %+v", name, got.Dropped)
		}
		if !chooser.NeedsOriginalLanguage([]aiostreams.Stream{s}) {
			t.Errorf("%s: judging it needs the original language", name)
		}
	}
	subs := rel("Film.2021.1080p.SUBS.SPA.mkv", 2000*mb, subtitleTracks(aiostreams.MediaTrack{Index: 3}, aiostreams.MediaTrack{Index: 4, Lang: "English"}))
	other := rel("Other.2021.1080p.mkv", 2000*mb)
	got := chooser.Choose([]aiostreams.Stream{other, subs}, movieIn(lang(nil, []string{"es"}), "en"))
	if got.Candidates[0].Stream.Filename != subs.Filename {
		t.Errorf("an unread subtitle track leaves the name's Spanish subs: %v", names(got.Candidates))
	}
}

func TestEveryLanguageAIOStreamsNamesATrackIsRead(t *testing.T) {
	t.Parallel()
	for name, code := range map[string]string{
		"Bengali": "bn", "Punjabi": "pa", "Marathi": "mr", "Gujarati": "gu", "Kannada": "kn", "Malayalam": "ml",
		"Persian": "fa", "Lithuanian": "lt", "Latvian": "lv", "Estonian": "et", "Slovak": "sk", "Serbian": "sr",
		"Croatian": "hr", "Slovenian": "sl", "Malay": "ms", "Latino": "es-419", "Portuguese (Brazil)": "pt-BR",
	} {
		s := rel("Film.2021.1080p.WEB-DL.mkv", 2000*mb, audioTracks(aiostreams.MediaTrack{Lang: name}))
		if got := chooser.Choose([]aiostreams.Stream{s}, movieIn(lang([]string{code}, nil), "en")); len(got.Candidates) != 1 {
			t.Errorf("%s: %+v", name, got.Dropped)
		}
	}
}

func TestAnUnlabelledMainTrackKeepsTheLanguageTheNameGives(t *testing.T) {
	t.Parallel()
	s := rel("Film.2021.ENGLISH.1080p.WEB-DL.mkv", 2000*mb, langs("English"), audioTracks(
		aiostreams.MediaTrack{Index: 1}, aiostreams.MediaTrack{Index: 2, Lang: "English", Commentary: true},
	))
	got := chooser.Choose([]aiostreams.Stream{s}, movieIn(lang([]string{"en"}, nil), "es"))
	if len(got.Candidates) != 1 || len(got.Dropped) != 0 {
		t.Errorf("the name says English, so the English commentary does not refuse it: %+v", got.Dropped)
	}
}

func TestALanguageOnlyOnTracksThatDoNotCountIsDroppedFromTheFlatList(t *testing.T) {
	t.Parallel()
	s := rel("Film.2021.1080p.WEB-DL.mkv", 2000*mb, langs("English"), audioTracks(
		aiostreams.MediaTrack{Index: 1}, aiostreams.MediaTrack{Index: 2, Lang: "English", Commentary: true},
	))
	got := chooser.Choose([]aiostreams.Stream{s}, movieIn(lang([]string{"en"}, nil), "es"))
	if len(got.Candidates) != 0 || len(got.Dropped) != 1 || got.Dropped[0].Reason != chooser.AudioLanguageUnknown {
		t.Errorf("English commentary is not English audio: %+v", got)
	}

	other := rel("Other.2021.1080p.mkv", 2000*mb)
	unnamed := rel("Film.2021.1080p.mkv", 2000*mb, subtitled("Spanish"), subtitleTracks(
		aiostreams.MediaTrack{Index: 3}, aiostreams.MediaTrack{Index: 4, Lang: "Spanish", Forced: true},
	))
	got = chooser.Choose([]aiostreams.Stream{other, unnamed}, movieIn(lang(nil, []string{"es"}), "en"))
	if got.Candidates[0].Stream.Filename != other.Filename {
		t.Errorf("forced Spanish subtitles are not Spanish subtitles: %v", names(got.Candidates))
	}

	named := rel("Film.2021.1080p.SUBS.SPA.mkv", 2000*mb, subtitled("Spanish"), subtitleTracks(
		aiostreams.MediaTrack{Index: 3}, aiostreams.MediaTrack{Index: 4, Lang: "Spanish", Forced: true},
	))
	got = chooser.Choose([]aiostreams.Stream{other, named}, movieIn(lang(nil, []string{"es"}), "en"))
	if got.Candidates[0].Stream.Filename != named.Filename {
		t.Errorf("the name's Spanish subs keep their credit: %v", names(got.Candidates))
	}
}
