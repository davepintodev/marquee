import { expect, test } from "vitest";
import { hrefOf, parseRoute } from "./route";

test("hashes name the wall, the grid, Activity, Health or a title; anything else is the wall", () => {
  expect(parseRoute("")).toEqual({ name: "wall" });
  expect(parseRoute("#/")).toEqual({ name: "wall" });
  expect(parseRoute("#/grid")).toEqual({ name: "grid" });
  expect(parseRoute("#/activity")).toEqual({ name: "activity" });
  expect(parseRoute("#/health")).toEqual({ name: "health" });
  expect(parseRoute("#/settings")).toEqual({ name: "settings" });
  expect(parseRoute("#/title/series-1408")).toEqual({
    name: "title",
    id: "series-1408",
  });
  expect(parseRoute("#/title/movie-5")).toEqual({
    name: "title",
    id: "movie-5",
  });
  expect(parseRoute("#/settings/new-profile")).toEqual({
    name: "settings",
    profile: { kind: "new" },
  });
  expect(parseRoute("#/settings/profile/tv%20safe")).toEqual({
    name: "settings",
    profile: { kind: "edit", name: "tv safe" },
  });
  expect(parseRoute("#/settings/profile/%E0%A4%A")).toEqual({
    name: "settings",
  });
  expect(parseRoute("#/title/book-5")).toEqual({ name: "wall" });
  expect(parseRoute("#/title/movie-5/extra")).toEqual({ name: "wall" });
});

test("a route's href parses back to the same route", () => {
  for (const r of [
    { name: "wall" },
    { name: "grid" },
    { name: "activity" },
    { name: "health" },
    { name: "settings" },
    { name: "settings", profile: { kind: "new" } },
    { name: "settings", profile: { kind: "edit", name: "new" } },
    { name: "settings", profile: { kind: "edit", name: "a/b ?#" } },
    { name: "title", id: "movie-9" },
  ] as const) {
    expect(parseRoute(hrefOf(r))).toEqual(r);
  }
});

test("a title's address may name its tab, and a tab the page does not know is no address", () => {
  expect(parseRoute("#/title/movie-5/releases")).toEqual({
    name: "title",
    id: "movie-5",
    tab: "releases",
  });
  expect(hrefOf({ name: "title", id: "series-3", tab: "episodes" })).toBe(
    "#/title/series-3/episodes",
  );
  expect(
    parseRoute(hrefOf({ name: "title", id: "movie-9", tab: "overview" })),
  ).toEqual({
    name: "title",
    id: "movie-9",
    tab: "overview",
  });
  expect(parseRoute("#/title/movie-5/cast")).toEqual({ name: "wall" });
});

test("#/explore is the Explore page and its href parses back", () => {
  expect(parseRoute("#/explore")).toEqual({ name: "explore" });
  expect(hrefOf({ name: "explore" })).toBe("#/explore");
  expect(parseRoute("#/explore/x")).toEqual({ name: "wall" });
});
