import type { DiscoverGenre, DiscoverQuery } from "./api/types";

export interface DiscoverFilters {
  kind: "movie" | "series";
  genre?: DiscoverGenre;
  decade?: number;
  maxRuntime?: number;
  minScore?: number;
  language?: string;
  // Out to stream when absent.
  release?: "upcoming";
}

export const NO_FILTERS: DiscoverFilters = { kind: "movie" };

export const GENRES: { key: DiscoverGenre; label: string; movieOnly?: true }[] =
  [
    { key: "action", label: "Action" },
    { key: "adventure", label: "Adventure" },
    { key: "animation", label: "Animation" },
    { key: "comedy", label: "Comedy" },
    { key: "crime", label: "Crime" },
    { key: "documentary", label: "Documentary" },
    { key: "drama", label: "Drama" },
    { key: "family", label: "Family" },
    { key: "fantasy", label: "Fantasy" },
    { key: "history", label: "History", movieOnly: true },
    { key: "horror", label: "Horror", movieOnly: true },
    { key: "music", label: "Music", movieOnly: true },
    { key: "mystery", label: "Mystery" },
    { key: "romance", label: "Romance", movieOnly: true },
    { key: "science_fiction", label: "Science fiction" },
    { key: "thriller", label: "Thriller", movieOnly: true },
    { key: "war", label: "War" },
    { key: "western", label: "Western" },
  ];

export const DECADES = [2020, 2010, 2000, 1990, 1980, 1970, 1960, 1950];

export const RUNTIMES: Record<
  DiscoverFilters["kind"],
  { minutes: number; label: string }[]
> = {
  movie: [
    { minutes: 90, label: "Under 90 min" },
    { minutes: 120, label: "Under 2 h" },
  ],
  series: [
    { minutes: 30, label: "Under 30 min" },
    { minutes: 60, label: "Under 1 h" },
  ],
};

export const SCORES = [6, 7, 8];

export const RELEASES = { out: "Streaming now", upcoming: "Coming soon" };

export const LANGUAGES: { code: string; label: string }[] = [
  { code: "en", label: "English" },
  { code: "es", label: "Spanish" },
  { code: "fr", label: "French" },
  { code: "de", label: "German" },
  { code: "it", label: "Italian" },
  { code: "ja", label: "Japanese" },
  { code: "ko", label: "Korean" },
  { code: "zh", label: "Chinese" },
  { code: "hi", label: "Hindi" },
  { code: "da", label: "Danish" },
  { code: "sv", label: "Swedish" },
  { code: "no", label: "Norwegian" },
  { code: "pt", label: "Portuguese" },
];

// A filter the kind cannot ask for is dropped, so a typed address never ends on a page the service refuses.
export function fitKind(f: DiscoverFilters): DiscoverFilters {
  const out = { ...f };
  if (
    out.kind === "series" &&
    GENRES.find((g) => g.key === out.genre)?.movieOnly
  )
    delete out.genre;
  if (
    out.maxRuntime !== undefined &&
    !RUNTIMES[out.kind].some((r) => r.minutes === out.maxRuntime)
  )
    delete out.maxRuntime;
  return out;
}

// The other kind keeps every filter it has a counterpart for: a genre by its name, a runtime by its place in the list.
export function switchKind(
  f: DiscoverFilters,
  kind: DiscoverFilters["kind"],
): DiscoverFilters {
  if (f.kind === kind) return f;
  const out = { ...f, kind };
  const i = RUNTIMES[f.kind].findIndex((r) => r.minutes === f.maxRuntime);
  if (i >= 0) out.maxRuntime = RUNTIMES[kind][i].minutes;
  return fitKind(out);
}

export function isFiltered(f: DiscoverFilters) {
  return (
    f.genre !== undefined ||
    f.decade !== undefined ||
    f.maxRuntime !== undefined ||
    f.minScore !== undefined ||
    f.language !== undefined ||
    f.release !== undefined
  );
}

// Unknown or malformed values in a typed address are dropped one by one, so the rest of the filters still apply.
export function parseFilters(search: string): DiscoverFilters {
  const p = new URLSearchParams(search);
  const f: DiscoverFilters = {
    kind: p.get("kind") === "series" ? "series" : "movie",
  };
  const genre = p.get("genre");
  const g = GENRES.find((x) => x.key === genre);
  if (g) f.genre = g.key;
  const decade = Number(p.get("decade"));
  if (DECADES.includes(decade)) f.decade = decade;
  const runtime = Number(p.get("maxRuntime"));
  if (runtime > 0) f.maxRuntime = runtime;
  const score = Number(p.get("minScore"));
  if (SCORES.includes(score)) f.minScore = score;
  const lang = p.get("language");
  if (lang && LANGUAGES.some((l) => l.code === lang)) f.language = lang;
  if (p.get("release") === "upcoming") f.release = "upcoming";
  return fitKind(f);
}

export function searchOf(f: DiscoverFilters): string {
  const p = new URLSearchParams();
  if (f.kind !== "movie") p.set("kind", f.kind);
  if (f.genre) p.set("genre", f.genre);
  if (f.decade !== undefined) p.set("decade", String(f.decade));
  if (f.maxRuntime !== undefined) p.set("maxRuntime", String(f.maxRuntime));
  if (f.minScore !== undefined) p.set("minScore", String(f.minScore));
  if (f.language) p.set("language", f.language);
  if (f.release) p.set("release", f.release);
  return p.toString();
}

export function queryOf(f: DiscoverFilters, page: number): DiscoverQuery {
  return {
    kind: f.kind,
    genre: f.genre,
    decade: f.decade,
    maxRuntime: f.maxRuntime,
    minScore: f.minScore,
    language: f.language,
    release: f.release,
    page,
  };
}
