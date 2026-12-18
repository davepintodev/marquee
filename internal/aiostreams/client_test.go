package aiostreams_test

import (
	"context"
	"reflect"
	"testing"

	"github.com/davepintodev/marquee/internal/aiostreams"
	"github.com/davepintodev/marquee/internal/aiostreamsfake"
	"github.com/davepintodev/marquee/internal/config"
)

func TestSearchDecodesFormatTagsAndSeasonPack(t *testing.T) {
	t.Parallel()
	fake := aiostreamsfake.New()
	defer fake.Close()
	fake.Answer("series", "tt1:1", []byte(`{"success":true,"data":{"results":[
	{"filename":"Show.S01.2160p.WEB-DL.DDP5.1.Atmos.DV.HDR10+.mkv","size":9000000000,"cached":true,
	 "parsedFile":{"resolution":"2160p","quality":"WEB-DL","encode":"HEVC","seasons":[1],
	  "audioTags":["DD+","Atmos"],"audioChannels":["5.1"],"visualTags":["DV","HDR10+"],"seasonPack":true}},
	{"filename":"Show.S01E02.mkv","size":900000000,"cached":true,"parsedFile":{"resolution":"1080p"}}
	]}}`))
	c, err := aiostreams.New(aiostreams.Options{Manifest: config.Secret(fake.ManifestURL())})
	if err != nil {
		t.Fatal(err)
	}
	got, err := c.Search(context.Background(), "series", "tt1:1")
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 {
		t.Fatalf("want 2 streams, got %d", len(got))
	}
	pf := got[0].ParsedFile
	if !reflect.DeepEqual(pf.AudioTags, []string{"DD+", "Atmos"}) ||
		!reflect.DeepEqual(pf.AudioChannels, []string{"5.1"}) ||
		!reflect.DeepEqual(pf.VisualTags, []string{"DV", "HDR10+"}) || !pf.SeasonPack {
		t.Errorf("format fields not decoded: %+v", pf)
	}
	if p := got[1].ParsedFile; p.AudioTags != nil || p.VisualTags != nil || p.SeasonPack {
		t.Errorf("a release without the fields keeps them empty: %+v", p)
	}
}

func TestSearchDecodesAudioAndSubtitleTracks(t *testing.T) {
	t.Parallel()
	fake := aiostreamsfake.New()
	defer fake.Close()
	fake.Answer("movie", "tt1", []byte(`{"success":true,"data":{"results":[
	{"filename":"Film.2021.1080p.mkv","size":2000000000,"cached":true,
	 "parsedFile":{"resolution":"1080p","languages":["English"],"subtitles":["Spanish"],
	  "audioTracks":[{"index":1,"lang":"English","codec":"eac3","channels":"5.1","default":true,"original":true},
	   {"index":2,"lang":"English","title":"Director's Commentary","commentary":true},
	   {"index":3,"lang":"Latino","dub":true}],
	  "subtitleTracks":[{"index":4,"lang":"Spanish","forced":true,"hearingImpaired":true}]}},
	{"filename":"Film.2021.720p.mkv","size":900000000,"cached":true,
	 "parsedFile":{"resolution":"720p","languages":["English"],"subtitles":["Spanish"]}}
	]}}`))
	c, err := aiostreams.New(aiostreams.Options{Manifest: config.Secret(fake.ManifestURL())})
	if err != nil {
		t.Fatal(err)
	}
	got, err := c.Search(context.Background(), "movie", "tt1")
	if err != nil {
		t.Fatal(err)
	}
	pf := got[0].ParsedFile
	wantAudio := []aiostreams.MediaTrack{
		{Index: 1, Lang: "English", Codec: "eac3", Channels: "5.1", Default: true, Original: true},
		{Index: 2, Lang: "English", Title: "Director's Commentary", Commentary: true},
		{Index: 3, Lang: "Latino", Dub: true},
	}
	if !reflect.DeepEqual(pf.AudioTracks, wantAudio) {
		t.Errorf("audio tracks = %+v", pf.AudioTracks)
	}
	if want := []aiostreams.MediaTrack{{Index: 4, Lang: "Spanish", Forced: true, HearingImpaired: true}}; !reflect.DeepEqual(pf.SubtitleTracks, want) {
		t.Errorf("subtitle tracks = %+v", pf.SubtitleTracks)
	}
	if p := got[1].ParsedFile; p.AudioTracks != nil || p.SubtitleTracks != nil ||
		!reflect.DeepEqual(p.Languages, []string{"English"}) || !reflect.DeepEqual(p.Subtitles, []string{"Spanish"}) {
		t.Errorf("a result without tracks keeps only the flat lists: %+v", p)
	}
}
