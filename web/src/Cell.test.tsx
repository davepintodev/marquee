// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Api } from "./api/client";
import type { Badge, TitleSummary } from "./api/types";
import { Cell } from "./Cell";
import { said, shapeOf } from "./cellState";
import dotCss from "./dot.css?raw";

const api = { imageUrl: (p: string) => `http://marquee.test${p}` } as Api;

const parasite = (
  badge: Badge,
  nextSearchAt?: string | null,
): TitleSummary => ({
  id: "movie-2",
  tmdbId: 2,
  kind: "movie",
  title: "Parasite",
  year: 2019,
  overview: "",
  posterPath: "/api/images/poster/movie-2",
  backdropPath: "/api/images/backdrop/movie-2",
  inLibrary: true,
  monitored: true,
  badge,
  nextSearchAt,
});

const BADGES: Record<string, Badge> = {
  wanted: { state: "wanted", label: "Wanted" },
  searching: { state: "searching", label: "Searching" },
  downloading: {
    state: "downloading",
    label: "Downloading 64%",
    percent: 64,
  },
  stalled: { state: "stalled", label: "Stalled" },
  not_found: { state: "not_found", label: "Not found" },
  missing: { state: "missing", label: "Missing" },
  caching: { state: "caching", label: "Caching 42%", percent: 42 },
  partial_season: {
    state: "partial_season",
    label: "Season 4 · 3 missing",
    season: 4,
    missingCount: 3,
  },
};

const mouse = { pointerType: "mouse" };
const touch = { pointerType: "touch" };
let clock = Date.now();

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.useFakeTimers({ now: (clock += 60_000) });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const draw = (
  badge: Badge,
  onSelect = vi.fn(),
  nextSearchAt?: string | null,
) => {
  const { container } = render(
    <Cell
      api={api}
      title={parasite(badge, nextSearchAt)}
      onSelect={onSelect}
    />,
  );
  const cell = container.querySelector<HTMLButtonElement>("button.cell")!;
  return {
    cell,
    disc: cell.querySelector<HTMLElement>(".cell-dot"),
    dot: cell.querySelector<HTMLElement>(".state-dot"),
    meter: cell.querySelector<HTMLElement>(".meter"),
    onSelect,
  };
};
const pills = () =>
  [...document.querySelectorAll<HTMLElement>(".tip:not([hidden])")].map(
    (p) => p.textContent,
  );
const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

test("every state still to come has a glyph of its own shape, told apart by more than colour", () => {
  const shapes = Object.fromEntries(
    Object.values(BADGES).map((b) => [b.state, draw(b).dot?.dataset.shape]),
  );
  cleanup();
  expect(shapes).toEqual({
    wanted: "ring",
    searching: "arc",
    downloading: "fill",
    stalled: "alert",
    not_found: "alert",
    missing: "dashed",
    caching: "cloud",
    partial_season: "alert",
  });
  const own = ["wanted", "searching", "downloading", "missing", "caching"];
  expect(new Set(own.map((s) => shapes[s])).size).toBe(own.length);
  expect(own.map((s) => shapes[s])).not.toContain(shapes.not_found);
});

test("a title on disk shows no glyph and no bar", () => {
  const { disc, meter, cell } = draw({
    state: "downloaded",
    label: "Downloaded",
  });
  expect(disc).toBeNull();
  expect(meter).toBeNull();
  expect(cell.getAttribute("aria-label")).toBe("Parasite (2019), Downloaded");
});

test("downloading fills the ring with its percent and draws the byte bar", () => {
  const { dot, meter, disc } = draw(BADGES.downloading);
  expect(dot!.style.getPropertyValue("--p")).toBe("64");
  expect(meter!.querySelector("i")!.style.width).toBe("64%");
  expect(disc!.dataset.state).toBe("downloading");
});

test("no state but downloading draws the bottom bar", () => {
  for (const b of Object.values(BADGES)) {
    const { meter } = draw(b);
    expect(!!meter, b.state).toBe(b.state === "downloading");
    cleanup();
  }
});

test("the cell's name carries the state the tip says", () => {
  const names = Object.values(BADGES).map((b) => {
    const n = draw(b).cell.getAttribute("aria-label");
    cleanup();
    return n;
  });
  expect(names).toEqual([
    "Parasite (2019), Wanted · waiting for its next search",
    "Parasite (2019), Searching",
    "Parasite (2019), Downloading · 64%",
    "Parasite (2019), Stalled · no data for a while",
    "Parasite (2019), Not found · will search again",
    "Parasite (2019), Not monitored",
    "Parasite (2019), Caching on TorBox · 42%",
    "Parasite (2019), Season 4 · 3 missing",
  ]);
});

test("a resting pointer on the glyph shows the state in a tip", () => {
  const { disc } = draw(BADGES.downloading);
  fireEvent.pointerEnter(disc!, mouse);
  wait(400);
  expect(pills()).toEqual(["Downloading · 64%"]);
  fireEvent.pointerLeave(disc!, mouse);
  wait(200);
  expect(pills()).toEqual([]);
});

test("keyboard focus on the cell shows the glyph's tip, and blur or Esc hides it", () => {
  const { cell } = draw(BADGES.not_found);
  fireEvent.keyDown(document.body, { key: "Tab" });
  act(() => cell.focus());
  expect(pills()).toEqual(["Not found · will search again"]);
  fireEvent.keyDown(cell, { key: "Escape" });
  expect(pills()).toEqual([]);
  act(() => cell.blur());
  fireEvent.keyDown(document.body, { key: "Tab" });
  act(() => cell.focus());
  expect(pills()).toEqual(["Not found · will search again"]);
  act(() => cell.blur());
  expect(pills()).toEqual([]);
});

test("a long press on the glyph shows the tip and does not open the title", () => {
  const { disc, onSelect } = draw(BADGES.missing);
  fireEvent.pointerDown(disc!, touch);
  wait(450);
  expect(pills()).toEqual(["Not monitored"]);
  fireEvent.pointerUp(disc!, touch);
  fireEvent.click(disc!);
  expect(onSelect).not.toHaveBeenCalled();
});

test("a tap on the poster away from the glyph still opens the title", () => {
  const { cell, onSelect } = draw(BADGES.wanted);
  fireEvent.click(cell.querySelector(".cell-art")!);
  expect(onSelect).toHaveBeenCalledTimes(1);
  expect(pills()).toEqual([]);
});

test("a mouse click on the glyph opens the title like the rest of the poster", () => {
  const { disc, onSelect } = draw(BADGES.not_found);
  fireEvent.pointerDown(disc!, mouse);
  fireEvent.pointerUp(disc!, mouse);
  fireEvent.click(disc!);
  expect(onSelect).toHaveBeenCalledTimes(1);
});

test("a short tap on the glyph shows its tip instead of opening the title", () => {
  const { disc, onSelect } = draw(BADGES.not_found);
  fireEvent.pointerDown(disc!, touch);
  fireEvent.pointerUp(disc!, touch);
  fireEvent.click(disc!);
  expect(onSelect).not.toHaveBeenCalled();
  expect(pills()).toEqual(["Not found · will search again"]);
});

test("the tip words name the state with its detail", () => {
  expect(said(BADGES.not_found)).toBe("Not found · will search again");
  expect(said({ state: "downloading", label: "Downloading" })).toBe(
    "Downloading · 0%",
  );
  expect(shapeOf("downloaded")).toBeNull();
});

test("the searching arc holds still when motion is reduced", () => {
  const reduced = dotCss.slice(dotCss.indexOf("prefers-reduced-motion"));
  expect(reduced).toMatch(/\[data-shape="arc"\][^}]*animation:\s*none/);
});

const inHoursFromNow = (h: number) =>
  new Date(Date.now() + h * 3600_000).toISOString();

test("a not-found title names when it is searched next, in the tip and the cell's name", () => {
  const { cell, disc } = draw(BADGES.not_found, vi.fn(), inHoursFromNow(6));
  expect(cell.getAttribute("aria-label")).toBe(
    "Parasite (2019), Not found · next try in 6h",
  );
  fireEvent.pointerEnter(disc!, mouse);
  wait(400);
  expect(pills()).toEqual(["Not found · next try in 6h"]);
});

test("the next try reads in hours, minutes, and shortly once due", () => {
  const now = new Date("2026-11-18T12:00:00Z");
  const told = (iso: string) => said(BADGES.not_found, iso, now);
  expect(told("2026-11-18T18:00:00Z")).toBe("Not found · next try in 6h");
  expect(told("2026-11-18T12:25:00Z")).toBe("Not found · next try in 25m");
  expect(told("2026-11-18T11:59:00Z")).toBe("Not found · next try shortly");
});

test("with no search scheduled the tip never names a time", () => {
  expect(said(BADGES.not_found, null)).toBe("Not found · will search again");
  expect(said(BADGES.not_found, undefined)).toBe(
    "Not found · will search again",
  );
  expect(said(BADGES.wanted, inHoursFromNow(6))).toBe(
    "Wanted · waiting for its next search",
  );
});
