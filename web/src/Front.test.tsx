// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  FakeEventSource,
  json,
  setupApp,
  BASE,
  type Handler,
  findSaid,
  querySaid,
} from "./testkit";
import type { TitleSummary } from "./api/types";
import { mostColourful, type Tint } from "./tint";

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

const onlyPages = serve(wall, (url) =>
  url.pathname.startsWith("/api/titles/")
    ? json({ error: "no such title in the library" }, 404)
    : json({ results: [dune] }),
);

const front = () => document.querySelector<HTMLElement>(".front")!;
const app = () => document.querySelector<HTMLElement>(".app")!;
const words = () =>
  within(front()).getByRole("button", {
    name: /what are we watching tonight\?/i,
  });
const arrow = () => front().querySelector<HTMLButtonElement>(".slot-arrow")!;
const searchbox = () =>
  screen.getByRole("searchbox", { name: /search movies and series/i });
const posters = () =>
  Array.from(front().querySelectorAll<HTMLButtonElement>(".ptile"));
const onWall = () => expect(app().dataset.screen).toBe("front");
const inApp = () => expect(app().dataset.screen).toBe("grid");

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

test("a wall tile whose title has no release year is named by the title alone", async () => {
  const marley = title(7, "movie", "Marley", {
    year: 0,
    inLibrary: true,
    badge: { state: "downloading", label: "Downloading 40%", percent: 40 },
  });
  const bare = title(8, "movie", "Bare", { year: 0 });
  await wallUp(
    serve({
      items: [marley, bare].map((t) => ({
        source: t.inLibrary ? "library" : "trending",
        title: t,
      })),
    }),
  );

  const names = new Set(posters().map((t) => t.getAttribute("aria-label")));
  expect(names).toEqual(new Set(["Marley, Downloading · 40%", "Bare"]));
});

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

test("the wall reads as loading, then shows still placeholders when there is nothing to show", async () => {
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  setupApp(async (url) => {
    await held;
    return url.pathname === "/api/wall"
      ? json({ items: [] })
      : json({ error: "nope" }, 404);
  }, "");
  expect(screen.getByLabelText("Posters").getAttribute("aria-busy")).toBe(
    "true",
  );
  expect(front().querySelectorAll(".pplaceholder").length).toBeGreaterThan(5);

  release();
  await within(front()).findByText(
    "Your library is empty. Search for a movie or series to add it.",
  );
  expect(screen.getByLabelText("Posters").getAttribute("aria-busy")).toBe(
    "false",
  );
  expect(
    within(front()).queryByRole("button", { name: /what are we watching/i }),
  ).toBeNull();
  fireEvent.click(within(front()).getByRole("button", { name: "Add a title" }));
  inApp();
});

test("a wall that failed to load says why on the front and Try again reloads it", async () => {
  let up = false;
  const { calls } = setupApp(
    (url) =>
      url.pathname !== "/api/wall"
        ? json({ error: "nope" }, 404)
        : up
          ? json(wall)
          : json({ error: "this part of marquee is not built yet" }, 501),
    "",
  );
  expect((await findSaid("alert", front())).textContent).toContain(
    "not built yet",
  );
  up = true;

  fireEvent.click(within(front()).getByRole("button", { name: /try again/i }));

  await waitFor(() => expect(posters().length).toBeGreaterThan(5));
  expect(querySaid("alert", front())).toBeNull();
  expect(calls.filter((u) => u.pathname === "/api/wall")).toHaveLength(2);
});

test.each([" ", "/"])(
  "%j opens the app screen with an empty search",
  async (key) => {
    await wallUp();

    fireEvent.keyDown(window, { key });

    inApp();
    expect((searchbox() as HTMLInputElement).value).toBe("");
  },
);

test("keys with Ctrl, Meta or Alt, and keys that are not characters, leave the wall alone", async () => {
  await wallUp();

  for (const init of [
    { key: "d", ctrlKey: true },
    { key: "d", metaKey: true },
    { key: "d", altKey: true },
    { key: "Shift" },
    { key: "ArrowDown" },
    { key: "Tab" },
  ]) {
    fireEvent.keyDown(window, init);
  }

  onWall();
  expect(window.location.hash).toBe("");
});

test("Enter or Space on a focused poster belongs to the poster: it opens the title's page, not the app", async () => {
  await wallUp(onlyPages);
  const tile = posters()[0];
  tile.focus();

  fireEvent.keyDown(tile, { key: "Enter" });
  fireEvent.keyDown(tile, { key: " " });
  onWall();
  fireEvent.click(tile);

  await screen.findByRole("main");
  expect(window.location.hash).toBe(`#/title/${tile.dataset.tid}`);
});

test("back on the wall no control of the app keeps the keyboard focus, so Enter and letters walk in again", async () => {
  await wallUp();
  fireEvent.click(words());
  await waitFor(() => expect(document.activeElement).toBe(searchbox()));

  fireEvent.keyDown(window, { key: "Escape" });
  await waitFor(onWall);

  expect(document.activeElement).toBe(document.body);
  fireEvent.keyDown(document.activeElement!, { key: "Enter" });
  inApp();
});

test("opening the app by its address, Esc still goes to the wall", async () => {
  await wallUp(serve(), "#/grid");
  inApp();

  fireEvent.keyDown(window, { key: "Escape" });

  await waitFor(onWall);
});

test("Esc closes a page first and lands back in the app; a second Esc goes to the wall", async () => {
  await wallUp(
    serve(wall, (url) =>
      url.pathname === "/api/health"
        ? json({
            status: "ok",
            dryRun: false,
            checks: [],
            libraryTotals: {
              movies: { monitored: 0, onDisk: 0, total: 0 },
              episodes: { monitored: 0, onDisk: 0, total: 0 },
            },
            libraryProblems: [],
          })
        : json({ error: "nope" }, 404),
    ),
  );
  fireEvent.click(words());
  fireEvent.click(await screen.findByRole("link", { name: "Health" }));
  await screen.findByRole("heading", { name: "Health" });
  expect(window.location.hash).toBe("#/health");

  fireEvent.keyDown(window, { key: "Escape" });
  await waitFor(() =>
    expect(screen.queryByRole("heading", { name: "Health" })).toBeNull(),
  );
  expect(window.location.hash).toBe("#/grid");
  inApp();

  fireEvent.keyDown(window, { key: "Escape" });
  await waitFor(onWall);
});

const houseDetail = {
  ...house,
  seasons: [],
  historySummary: "Nothing tried yet.",
};
const withDetail = serve(wall, (url) =>
  url.pathname === "/api/titles/series-2"
    ? json(houseDetail)
    : json({ error: "nope" }, 404),
);

test("a title opened from the wall with the keyboard hands focus to the grid's own tile when Back is pressed", async () => {
  const grid = serve(wall, (url) =>
    url.pathname === "/api/titles/series-2"
      ? json(houseDetail)
      : json({ error: "nope" }, 404),
  );
  await wallUp(grid);
  const poster = posters().find((t) =>
    /^House/.test(t.getAttribute("aria-label")!),
  )!;
  poster.focus();
  fireEvent.keyDown(poster, { key: "Enter" });
  fireEvent.click(poster);
  await screen.findByRole("heading", { name: "House", level: 1 });

  fireEvent.click(screen.getByRole("button", { name: "Back" }));

  await waitFor(() => expect(window.location.hash).toBe("#/grid"));
  const tile = within(
    document.querySelector<HTMLElement>(".library-stage")!,
  ).getByRole("button", { name: /^House/ });
  await waitFor(() => expect(document.activeElement).toBe(tile));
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

test("at rest the words take the colour of the most colourful poster touching them", async () => {
  await wallUp();
  const slot = front().querySelector<HTMLElement>(".slot-text")!;
  const s = rect(slot);
  const touching = posters().filter((t) => {
    const r = rect(t);
    const m = 12;
    return (
      r.x < s.x + s.w + m &&
      r.x + r.w > s.x - m &&
      r.y < s.y + s.h + m &&
      r.y + r.h > s.y - m
    );
  });
  expect(touching.length).toBeGreaterThan(0);

  await waitFor(() => expect(slot.style.getPropertyValue("--th")).not.toBe(""));

  expect(hueOf(slot)).toBe(
    mostColourful(touching.map((t) => swatch(srcOf(t))))!.h,
  );
  expect(hueOf(front().querySelector<HTMLElement>(".slot-arrow")!)).toBe(
    hueOf(slot),
  );
});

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

const logo = () =>
  screen.getByRole("link", { name: "marquee, home", hidden: true });

test("the logo link shows the outlined wordmark and keeps its name", async () => {
  await wallUp();

  const link = screen.getByRole("link", { name: "marquee, home" });
  expect(link.querySelector("svg path")).not.toBeNull();
});

test("the logo is a link by its name on the grid, so Enter on it works", async () => {
  await wallUp();
  fireEvent.click(words());

  expect(
    screen.getByRole("link", { name: "marquee, home" }).getAttribute("href"),
  ).toBe("#/");
});

test("a modified click on the logo is left to the browser", async () => {
  await wallUp();
  fireEvent.click(words());

  fireEvent.click(screen.getByRole("link", { name: "marquee, home" }), {
    ctrlKey: true,
  });

  inApp();
});

test("the logo from a title's page lands on the wall, with the page closed", async () => {
  await wallUp(onlyPages);
  fireEvent.click(
    posters().find((t) => /^Dune/.test(t.getAttribute("aria-label")!))!,
  );
  await screen.findByRole("heading", { name: "Dune", level: 1 });

  fireEvent.click(logo());

  await waitFor(onWall);
  expect(screen.queryByRole("heading", { name: "Dune", level: 1 })).toBeNull();
  expect(front().hasAttribute("inert")).toBe(false);
});

test("the logo from Activity lands on the wall, with Activity closed", async () => {
  await wallUp(
    serve(wall, () => json({ downloads: [], waiting: [], history: [] })),
  );
  fireEvent.click(words());
  fireEvent.click(await screen.findByRole("link", { name: "Activity" }));
  await screen.findByRole("heading", { name: "Activity", level: 1 });

  fireEvent.click(logo());

  await waitFor(onWall);
  expect(
    screen.queryByRole("heading", { name: "Activity", level: 1 }),
  ).toBeNull();
  expect(window.location.hash).toBe("#/");
});

test("the logo with the wall already showing leaves it showing", async () => {
  await wallUp();

  fireEvent.click(logo());

  onWall();
  expect(posters().length).toBeGreaterThan(5);
});
