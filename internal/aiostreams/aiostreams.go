// Package aiostreams is marquee's Source: it searches an AIOStreams
// instance for the releases of one title or episode.
package aiostreams

import "github.com/davepintodev/marquee/internal/config"

// ParsedFile is the part of AIOStreams' file-name parse that marquee uses.
type ParsedFile struct {
	Title        string `json:"title"`
	Resolution   string `json:"resolution"`
	Quality      string `json:"quality"`
	Encode       string `json:"encode"`
	ReleaseGroup string `json:"releaseGroup"`
	Seasons      []int  `json:"seasons"`
	Episodes     []int  `json:"episodes"`

	AudioTags     []string `json:"audioTags"`
	AudioChannels []string `json:"audioChannels"`
	VisualTags    []string `json:"visualTags"`
	SeasonPack    bool     `json:"seasonPack"`
	Upscaled      bool     `json:"upscaled"`
	Regraded      bool     `json:"regraded"`
	// Languages are the audio languages AIOStreams read from the release,
	// by English name ("English", "Spanish", "Latino") or "Multi".
	Languages []string `json:"languages"`
	// Subtitles are the subtitle languages AIOStreams read for the release,
	// named like Languages.
	Subtitles []string `json:"subtitles"`
	// AudioTracks and SubtitleTracks come from AIOStreams' media-info probe
	// (2.36+), so many results have neither.
	AudioTracks    []MediaTrack `json:"audioTracks"`
	SubtitleTracks []MediaTrack `json:"subtitleTracks"`
}

// MediaTrack is one audio or subtitle track of a file. Lang is named like
// ParsedFile.Languages, and is empty when the probe could not read it.
type MediaTrack struct {
	Index           int      `json:"index"`
	Lang            string   `json:"lang"`
	Codec           string   `json:"codec"`
	Title           string   `json:"title"`
	Tags            []string `json:"tags"`
	Channels        string   `json:"channels"`
	Default         bool     `json:"default"`
	Forced          bool     `json:"forced"`
	Commentary      bool     `json:"commentary"`
	Dub             bool     `json:"dub"`
	Original        bool     `json:"original"`
	HearingImpaired bool     `json:"hearingImpaired"`
	VisualImpaired  bool     `json:"visualImpaired"`
}

// Stream is one result of a search: one playable file. Its URL is a
// playback link that carries credentials, so it is a Secret and prints as
// a placeholder everywhere.
type Stream struct {
	URL        config.Secret `json:"url"`
	Filename   string        `json:"filename"`
	FolderName string        `json:"folderName"`
	Size       int64         `json:"size"`
	Type       string        `json:"type"`
	Service    string        `json:"service"`
	Cached     bool          `json:"cached"`
	Addon      string        `json:"addon"`
	Indexer    string        `json:"indexer"`
	InfoHash   string        `json:"infoHash"`
	Age        *float64      `json:"age"`
	ParsedFile *ParsedFile   `json:"parsedFile"`
}
