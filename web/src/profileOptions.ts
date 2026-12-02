export const QUALITIES = [
  "Remux-2160p",
  "Bluray-2160p",
  "WEBDL-2160p",
  "WEBRip-2160p",
  "HDTV-2160p",
  "Remux-1080p",
  "Bluray-1080p",
  "WEBDL-1080p",
  "WEBRip-1080p",
  "HDTV-1080p",
  "Bluray-720p",
  "WEBDL-720p",
  "WEBRip-720p",
  "HDTV-720p",
  "Bluray-576p",
  "Bluray-480p",
  "WEBDL-480p",
  "WEBRip-480p",
  "DVD",
  "SDTV",
  "CAM",
  "TELESYNC",
  "TELECINE",
  "DVDSCR",
  "Unknown",
];

export const TAGS = [
  "truehd",
  "dts-hd",
  "dts-x",
  "dd+-atmos",
  "dd+",
  "dts",
  "dd",
  "aac",
  "flac",
  "opus",
  "dv-p7",
  "dv",
  "hdr10+",
  "hdr10",
  "hdr",
  "av1",
  "hevc",
  "avc",
];

const LANGUAGE_CODES = [
  "en",
  "es",
  "es-419",
  "fr",
  "de",
  "it",
  "pt",
  "pt-BR",
  "nl",
  "sv",
  "da",
  "no",
  "fi",
  "pl",
  "ru",
  "uk",
  "tr",
  "el",
  "he",
  "ar",
  "hi",
  "ja",
  "ko",
  "zh",
  "th",
  "vi",
  "id",
];

function languageName(code: string) {
  try {
    return new Intl.DisplayNames(["en"], { type: "language" }).of(code);
  } catch {
    return undefined;
  }
}

export const LANGUAGES = LANGUAGE_CODES.map((value) => ({
  value,
  hint: languageName(value),
}));
