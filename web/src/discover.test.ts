import { expect, test } from "vitest";
import { parseFilters, searchOf, switchKind } from "./discover";

test.each([
  ["", "", "movie"],
  ["kind=series&genre=comedy", "kind=series&genre=comedy", "series"],
  ["genre=noir&decade=1995&minScore=11&language=xx&release=soon", "", "movie"],
  ["release=out", "", "movie"],
  [
    "kind=series&genre=horror&release=upcoming&maxRuntime=120",
    "kind=series&release=upcoming",
    "series",
  ],
  [
    "maxRuntime=120&minScore=7&language=ja&release=upcoming",
    "maxRuntime=120&minScore=7&language=ja&release=upcoming",
    "movie",
  ],
])("the hash %j reads back as %j", (hash, canonical, kind) => {
  const f = parseFilters(hash);
  expect(f.kind).toBe(kind);
  expect(searchOf(f)).toBe(canonical);
});

test.each([
  ["genre=action&maxRuntime=120", "kind=series&genre=action&maxRuntime=60"],
  [
    "genre=science_fiction&maxRuntime=90",
    "kind=series&genre=science_fiction&maxRuntime=30",
  ],
  [
    "genre=thriller&decade=1990&minScore=8",
    "kind=series&decade=1990&minScore=8",
  ],
  [
    "kind=series&genre=war&maxRuntime=60&release=upcoming",
    "genre=war&maxRuntime=120&release=upcoming",
  ],
])("switching %j to the other kind gives %j", (from, to) => {
  const f = parseFilters(from);
  expect(searchOf(switchKind(f, f.kind === "movie" ? "series" : "movie"))).toBe(
    to,
  );
});
