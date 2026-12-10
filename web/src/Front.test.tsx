// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { FakeEventSource, json, setupApp, type Handler } from "./testkit";
import type { TitleSummary } from "./api/types";
import { type Tint } from "./tint";

const tintOfFake = vi.hoisted(() => vi.fn());
vi.mock("./tint", async (original) => ({
  ...(await original<typeof import("./tint")>()),
  tintOf: tintOfFake,
}));

const swatch = (src: string): Tint => {
  const hue = [...src].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 360, 7);
  return { h: hue, s: 40, mass: src.includes("series-") ? 50 : 1 + (hue % 10) };
};

function title(
  tmdbId: number,
  kind: "movie" | "series",
  name: string,
  over: Partial<TitleSummary> = {},
): TitleSummary {
  return {
    id: `${kind}-${tmdbId}`,
    tmdbId,
    kind,
    title: name,
    year: 2020,
    overview: "",
    posterPath: `/api/images/poster/${kind}-${tmdbId}`,
    backdropPath: `/api/images/backdrop/${kind}-${tmdbId}`,
    inLibrary: false,
    ...over,
  };
}

const house = title(2, "series", "House", {
  year: 2004,
  inLibrary: true,
  monitored: true,
  badge: {
    state: "partial_season",
    label: "Season 4 · 3 missing",
    season: 4,
    missingCount: 3,
  },
});
const hail = title(3, "movie", "Project Hail Mary", {
  year: 2026,
  inLibrary: true,
  badge: { state: "downloading", label: "Downloading 40%", percent: 40 },
});
const dune = title(1, "movie", "Dune", { year: 2021 });
const wall = {
  items: [house, hail, dune].map((t) => ({
    source: t.inLibrary ? "library" : "trending",
    title: t,
  })),
};

const serve =
  (
    items: unknown = wall,
    extra: Handler = () => json({ results: [dune] }),
  ): Handler =>
  (url, init) =>
    url.pathname === "/api/wall"
      ? items instanceof Response
        ? items
        : json(items)
      : extra(url, init);

const front = () => document.querySelector<HTMLElement>(".front")!;
const words = () =>
  within(front()).getByRole("button", {
    name: /what are we watching tonight\?/i,
  });
const posters = () =>
  Array.from(front().querySelectorAll<HTMLButtonElement>(".ptile"));

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  tintOfFake.mockImplementation(async (src: string) => swatch(src));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.location.hash = "";
});

async function wallUp(handler: Handler = serve(), hash = "") {
  const world = setupApp(handler, hash);
  await waitFor(() => expect(posters().length).toBeGreaterThan(5));
  return world;
}

test("no poster sits next to its own twin when the titles repeat", async () => {
  const many = Array.from({ length: 14 }, (_, i) => ({
    source: "trending",
    title: title(100 + i, "movie", `Film ${i}`),
  }));
  await wallUp(serve({ items: many }));
  expect(posters().length).toBeGreaterThan(14);

  const boxes = posters().map((t) => ({
    name: t.getAttribute("aria-label"),
    x: parseFloat(t.style.left),
    y: parseFloat(t.style.top),
    w: parseFloat(t.style.width),
    h: parseFloat(t.style.height),
  }));
  boxes.forEach((a, i) =>
    boxes.slice(i + 1).forEach((b) => {
      if (a.name !== b.name) return;
      const apart =
        a.x + a.w + 2 < b.x ||
        b.x + b.w + 2 < a.x ||
        a.y + a.h + 2 < b.y ||
        b.y + b.h + 2 < a.y;
      expect(apart).toBe(true);
    }),
  );
});

test("progress for the opened title does not fetch it again, and the progress just drawn stays", async () => {
  const detail = { ...hail, seasons: [], historySummary: "", history: [] };
  const { calls } = await wallUp(
    serve(wall, (url) =>
      url.pathname === "/api/titles/movie-3"
        ? json(detail)
        : json({ error: "nope" }, 404),
    ),
  );
  fireEvent.click(
    posters().find((t) =>
      /^Project Hail Mary/.test(t.getAttribute("aria-label")!),
    )!,
  );
  await screen.findByRole("heading", { name: "Project Hail Mary", level: 1 });
  await waitFor(() => expect(FakeEventSource.open().length).toBe(1));
  const loads = () =>
    calls.filter((u) => u.pathname === "/api/titles/movie-3").length;
  const before = loads();

  for (const percent of [10, 20, 30]) {
    FakeEventSource.open()[0].emit("progress", {
      downloadId: "d",
      titleId: "movie-3",
      state: "downloading",
      percent,
      bytesDone: percent,
      bytesTotal: 100,
    });
  }

  expect(
    await screen.findByText("Downloading 30%", { selector: "b" }),
  ).toBeTruthy();
  await new Promise((r) => setTimeout(r, 30));
  expect(loads()).toBe(before);
  expect(screen.getByText("Downloading 30%", { selector: "b" })).toBeTruthy();
});

const hueOf = (slot: HTMLElement) =>
  parseFloat(slot.style.getPropertyValue("--th"));
const rect = (el: HTMLElement) => ({
  x: parseFloat(el.style.left),
  y: parseFloat(el.style.top),
  w: parseFloat(el.style.width),
  h: parseFloat(el.style.height),
});
const srcOf = (tile: HTMLElement) =>
  tile.querySelector("img")!.getAttribute("src")!;

test("a touch pointer and the pointer over the words themselves leave the colour as it was", async () => {
  await wallUp();
  const slot = front().querySelector<HTMLElement>(".slot-text")!;
  await waitFor(() => expect(slot.style.getPropertyValue("--th")).not.toBe(""));
  const rest = hueOf(slot);
  const wallEl = screen.getByLabelText("Posters");
  const other = posters().find((t) => swatch(srcOf(t)).h !== rest)!;
  const r = rect(other);

  fireEvent.pointerMove(wallEl, {
    pointerType: "touch",
    clientX: r.x + 5,
    clientY: r.y + 5,
  });
  fireEvent.pointerMove(words(), {
    pointerType: "mouse",
    clientX: r.x + 5,
    clientY: r.y + 5,
  });
  await new Promise((done) => setTimeout(done, 20));

  expect(hueOf(slot)).toBe(rest);
});

test("posters whose colour cannot be read leave the words in their default colour", async () => {
  tintOfFake.mockResolvedValue(null);
  await wallUp();
  await new Promise((done) => setTimeout(done, 20));

  expect(
    front()
      .querySelector<HTMLElement>(".slot-text")!
      .style.getPropertyValue("--th"),
  ).toBe("");
});
