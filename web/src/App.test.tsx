// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { App } from "./App";
import { colsOf, Library } from "./Library";
import { createApi } from "./api/client";
import { withCache } from "./api/cache";
import type { Badge, Title, TitleSummary, Wall } from "./api/types";
import { findSaid, querySaid } from "./testkit";

// jsdom's Request rejects relative URLs, so tests use an absolute base.
const BASE = "http://marquee.test";

function title(
  over: Partial<TitleSummary> & Pick<TitleSummary, "tmdbId" | "kind" | "title">,
): TitleSummary {
  return {
    id: `${over.kind}-${over.tmdbId}`,
    year: 2020,
    overview: "",
    posterPath: `/api/images/poster/${over.kind}-${over.tmdbId}`,
    backdropPath: `/api/images/backdrop/${over.kind}-${over.tmdbId}`,
    inLibrary: false,
    ...over,
  };
}

const downloaded: Badge = { state: "downloaded", label: "Downloaded" };
const dune = title({ tmdbId: 1, kind: "movie", title: "Dune", year: 2021 });
const house = title({
  tmdbId: 2,
  kind: "series",
  title: "House",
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
const hail = title({
  tmdbId: 3,
  kind: "movie",
  title: "Project Hail Mary",
  year: 2026,
  inLibrary: true,
  badge: downloaded,
});

const wall: Wall = {
  items: [
    { source: "library", title: house },
    { source: "library", title: hail },
    { source: "trending", title: dune },
  ],
};

type Handler = (url: URL, init: Request) => Response | Promise<Response>;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function setup(handler: Handler, hash = "#/grid") {
  window.location.hash = hash;
  const calls: URL[] = [];
  const writes: { method: string; path: string; body: unknown }[] = [];
  const fetchStub = vi.fn(async (input: Request) => {
    const url = new URL(input.url);
    calls.push(url);
    if (input.method !== "GET") {
      const text = await input.clone().text();
      writes.push({
        method: input.method,
        path: url.pathname,
        body: text ? JSON.parse(text) : undefined,
      });
    }
    return handler(url, input);
  });
  const api = createApi({
    baseUrl: BASE,
    fetch: fetchStub as unknown as typeof fetch,
  });
  render(<App api={api} />);
  return { calls, writes };
}

const grid = () => within(document.querySelector<HTMLElement>(".grid-screen")!);
const bar = () =>
  screen.getByRole("searchbox", { name: /search movies and series/i });
const type = (v: string) => fireEvent.change(bar(), { target: { value: v } });

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

test("a slow answer to an old query never replaces the newer results", async () => {
  let release!: () => void;
  const slow = new Promise<void>((r) => (release = r));
  setup(async (url) => {
    if (url.pathname === "/api/wall") return json(wall);
    if (url.searchParams.get("q") === "du") {
      await slow;
      return json({ results: [house] });
    }
    return json({ results: [dune] });
  });
  await grid().findAllByRole("button", { name: /house/i });

  type("du");
  await new Promise((r) => setTimeout(r, 300));
  type("dune");
  await screen.findByRole("list", { name: /results/i });
  release();
  await new Promise((r) => setTimeout(r, 50));

  const results = screen.getByRole("list", { name: /results/i });
  expect(within(results).getAllByRole("listitem")).toHaveLength(1);
  expect(within(results).queryByText("House")).toBeNull();
});

test("a new query never shows the old query's results while its own answer is pending", async () => {
  setup((url) => {
    if (url.pathname === "/api/wall") return json(wall);
    if (url.searchParams.get("q") === "dune") return json({ results: [dune] });
    return new Promise<Response>(() => {});
  });
  await grid().findAllByRole("button", { name: /house/i });
  type("dune");
  await screen.findByRole("list", { name: /results/i });

  type("");
  type("x");

  expect(screen.queryByRole("list", { name: /results/i })).toBeNull();
});

test("a new query never shows the old query's error while its own answer is pending", async () => {
  setup((url) => {
    if (url.pathname === "/api/wall") return json(wall);
    if (url.searchParams.get("q") === "dune")
      return json({ error: "TMDB did not answer" }, 502);
    return new Promise<Response>(() => {});
  });
  await grid().findAllByRole("button", { name: /house/i });
  type("dune");
  await findSaid("alert");

  type("");
  type("x");

  expect(querySaid("alert")).toBeNull();
});

test("a library tile whose image failed tries the new image when its title gets another poster", async () => {
  const api = createApi({
    baseUrl: BASE,
    fetch: (async () => json(wall)) as unknown as typeof fetch,
  });
  const { rerender } = render(<Library api={api} items={[house, hail]} />);
  const [tile] = screen.getAllByRole("button", { name: /\(20\d\d\)/ });
  fireEvent.error(tile.querySelector("img")!);
  expect(tile.querySelector("img")).toBeNull();

  rerender(
    <Library
      api={api}
      items={[{ ...house, posterPath: "/api/images/poster/series-22" }, hail]}
    />,
  );

  const again = screen.getAllByRole("button", { name: /\(20\d\d\)/ })[0];
  expect(again.querySelector("img")?.getAttribute("src")).toContain(
    "series-22",
  );
});

const dunePage = { ...dune, overview: "Paul Atreides leads the Fremen." };
const duneAdded = {
  ...dunePage,
  inLibrary: true,
  monitored: true,
  badge: { state: "searching" as const, label: "Searching" },
  seasons: [],
  historySummary: "Nothing tried yet.",
};

const pageWall: Wall = {
  items: [
    { source: "library", title: house },
    { source: "trending", title: dunePage },
  ],
};

const notFound = () => json({ error: "no such title in the library" }, 404);

function pageApi(extra: Handler = notFound): Handler {
  return (url, init) => {
    if (url.pathname === "/api/wall") return json(pageWall);
    if (url.pathname === "/api/search")
      return json({ results: [dunePage, house] });
    return extra(url, init);
  };
}

const isAdd = (url: URL, init: Request) =>
  init.method === "POST" && url.pathname === "/api/titles";
const addAnswering =
  (answer: () => Response | Promise<Response>): Handler =>
  (url, init) =>
    isAdd(url, init) ? answer() : notFound();

// A title outside the library is reached the way the owner reaches it: by searching for it.
const openTile = async (name: RegExp) => {
  await openTileClick(name);
  // The library's own main goes as the page opens, and the page's arrives with its code.
  await waitFor(() =>
    expect(document.querySelector(".grid-screen [role=main]")).toBeNull(),
  );
  await screen.findByRole("main");
};
const openTileClick = async (name: RegExp) => {
  await grid().findByRole("list", { name: "Library titles" });
  if (!grid().queryByRole("button", { name })) {
    type("dune");
    const results = await screen.findByRole("list", { name: /results/i });
    fireEvent.click(within(results).getByRole("button", { name }));
    return;
  }
  fireEvent.click((await grid().findAllByRole("button", { name }))[0]);
};
const page = () => within(screen.getByRole("main"));

test("pressing Add twice quickly sends one request", async () => {
  let release!: () => void;
  const hold = new Promise<void>((r) => (release = r));
  const { writes } = setup(
    pageApi(
      addAnswering(async () => {
        await hold;
        return json(duneAdded, 201);
      }),
    ),
  );
  await openTile(/^Dune \(2021\)/);
  const add = await page().findByRole("button", { name: "Add" });

  fireEvent.click(add);
  fireEvent.click(add);
  release();

  await page().findByRole("button", { name: "Searching…" });
  expect(writes).toHaveLength(1);
});

test("the toast goes away by itself", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    setup(pageApi(addAnswering(() => json(duneAdded, 201))));
    await openTile(/^Dune \(2021\)/);
    fireEvent.click(await page().findByRole("button", { name: "Add" }));
    await findSaid("status");

    await vi.advanceTimersByTimeAsync(6000);

    await waitFor(() => expect(querySaid("status")).toBeNull());
  } finally {
    vi.useRealTimers();
  }
});

test("colsOf caps grid column calculation at 1760px to match the stage max-width", () => {
  expect(colsOf(3200)).toBe(colsOf(1760));
  expect(colsOf(2400)).toBe(colsOf(1760));
});

const EMPTY_HEALTH = {
  status: "ok",
  dryRun: false,
  checks: [{ id: "tmdb", name: "TMDB", status: "ok", message: "Fine." }],
  libraryProblems: [],
  libraryTotals: {
    movies: { monitored: 0, onDisk: 0, total: 0 },
    episodes: { monitored: 0, onDisk: 0, total: 0 },
  },
};

test("a blank query never reaches the API and keeps the library", async () => {
  let searches = 0;
  setup((url) => {
    if (url.pathname === "/api/wall") return json(wall);
    if (url.pathname === "/api/downloads")
      return json({ paused: false, downloads: [] });
    if (url.pathname === "/api/search") {
      searches++;
      return json({ results: [] });
    }
    return json({ error: "nope" }, 404);
  }, "#/grid");
  await grid().findAllByRole("button", { name: /house/i });
  type("   ");
  await new Promise((r) => setTimeout(r, 300));
  expect(searches).toBe(0);
  expect(screen.queryByRole("list", { name: "Results" })).toBeNull();
});

test("a tile with no year shows no 0", async () => {
  const movie = title({
    tmdbId: 10,
    kind: "movie",
    title: "Marley Movie",
    year: 0,
    inLibrary: true,
    badge: { state: "downloaded", label: "Downloaded" },
  });
  const series = title({
    tmdbId: 11,
    kind: "series",
    title: "Marley Series",
    year: 0,
    inLibrary: true,
    badge: { state: "downloaded", label: "Downloaded" },
  });
  setup((url) => {
    if (url.pathname === "/api/wall")
      return json({
        items: [
          { source: "library", title: movie },
          { source: "library", title: series },
        ],
      });
    if (url.pathname === "/api/downloads")
      return json({ paused: false, downloads: [] });
    return json({ error: "nope" }, 404);
  }, "#/grid");
  await grid().findByRole("list", { name: "Library titles" });
  for (const [name, kind] of [
    ["Marley Movie", "Movie"],
    ["Marley Series", "Series"],
  ] as const) {
    const tile = await grid().findByRole("button", {
      name: new RegExp(`^${name}(,|$)`),
    });
    expect(tile.querySelector(".cell-meta")?.textContent).toBe(kind);
    expect(tile.getAttribute("aria-label")).not.toMatch(/\b0\b/);
  }
});

test("the library shows a skeleton and reads as loading only while the wall loads, not once it is empty", async () => {
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  setup(async (url) => {
    if (url.pathname === "/api/wall") {
      await held;
      return json({ items: [] });
    }
    if (url.pathname === "/api/downloads")
      return json({ paused: false, downloads: [] });
    return json({ error: "nope" }, 404);
  }, "#/grid");
  await waitFor(() =>
    expect(document.querySelector(".library-stage .sk")).not.toBeNull(),
  );
  const stage = document.querySelector<HTMLElement>(".library-stage")!;
  expect(stage.querySelector('[role="status"]')?.textContent).toBe(
    "Loading the library",
  );
  expect(stage.textContent).not.toMatch(/loading…|searching…/i);
  const busy = [
    document.querySelector(".grid-screen [aria-label='Library']")!,
    document.querySelector("[aria-label='Posters']")!,
  ];
  for (const el of busy) expect(el.getAttribute("aria-busy")).toBe("true");
  release();
  expect(await screen.findByText(/your library is empty/i)).toBeTruthy();
  expect(stage.querySelectorAll(".sk")).toHaveLength(0);
  for (const el of busy) expect(el.getAttribute("aria-busy")).toBe("false");
});

test("the library's skeleton gives way to the titles", async () => {
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  setup(async (url) => {
    if (url.pathname === "/api/wall") {
      await held;
      return json(wall);
    }
    if (url.pathname === "/api/downloads")
      return json({ paused: false, downloads: [] });
    return json({ error: "nope" }, 404);
  }, "#/grid");
  await waitFor(() =>
    expect(document.querySelector(".library-stage .sk")).not.toBeNull(),
  );
  release();
  await grid().findAllByRole("button", { name: /house/i });
  expect(document.querySelectorAll(".library-stage .sk")).toHaveLength(0);
});

test("search shows skeleton placeholders while results are loading", async () => {
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  setup(async (url) => {
    if (url.pathname === "/api/wall") return json(wall);
    if (url.pathname === "/api/downloads")
      return json({ paused: false, downloads: [] });
    if (url.pathname === "/api/search") {
      await held;
      return json({ results: [dune] });
    }
    return json({ error: "nope" }, 404);
  }, "#/grid");
  await grid().findAllByRole("button", { name: /house/i });
  type("dune");
  const panel = document.querySelector<HTMLElement>(".search-panel")!;
  await waitFor(() => expect(panel.querySelector(".sk")).not.toBeNull());
  release();
  await screen.findByRole("list", { name: /results/i });
  expect(panel.querySelectorAll(".sk")).toHaveLength(0);
});

test("the facts line of a title still loading shows no year 0", async () => {
  const marley = title({
    tmdbId: 20,
    kind: "movie",
    title: "Marley",
    year: 0,
    inLibrary: true,
    badge: { state: "missing", label: "Missing" },
  });
  setup((url, init) => {
    if (url.pathname === "/api/wall")
      return json({ items: [{ source: "library", title: marley }] });
    if (url.pathname === "/api/downloads")
      return json({ paused: false, downloads: [] });
    if (url.pathname === `/api/titles/${marley.id}` && init.method === "GET")
      return new Promise<Response>(() => {});
    return json({ error: "nope" }, 404);
  }, "#/grid");
  fireEvent.click(await grid().findByRole("button", { name: /^Marley/ }));
  const facts = await waitFor(() => {
    const el = document.querySelector(".ts-facts");
    expect(el).not.toBeNull();
    return el!;
  });
  expect(facts.textContent).toBe("Movie");
});

test("with nothing moving the Activity link has no badge; Health checks once and coming back reads its answer", async () => {
  let checks = 0;
  let downloads = 0;
  const queuedDownload = {
    id: "c",
    titleId: "movie-335984",
    titleName: "Blade Runner 2049",
    releaseName: "x",
    state: "queued",
    percent: 0,
    bytesDone: 0,
    bytesTotal: 1,
    stalled: false,
    bytesPerSecond: 0,
  };
  const fetchStub = vi.fn(async (input: Request) => {
    const url = new URL(input.url);
    if (url.pathname === "/api/wall") return json({ items: [] });
    if (url.pathname === "/api/downloads") {
      downloads++;
      return json({ paused: false, downloads: [queuedDownload] });
    }
    if (url.pathname === "/api/health") {
      checks++;
      return json(EMPTY_HEALTH);
    }
    return json({ error: "nope" }, 404);
  });
  const api = withCache(
    createApi({
      baseUrl: BASE,
      fetch: fetchStub as unknown as typeof fetch,
    }),
  );
  window.location.hash = "#/grid";
  render(<App api={api} />);
  const nav = await screen.findByRole("navigation", { name: "Pages" });
  const activity = within(nav).getByRole("link", { name: "Activity" });
  await waitFor(() => expect(downloads).toBeGreaterThan(0));
  expect(activity.textContent).toBe("");
  await waitFor(() => expect(checks).toBeGreaterThan(0));
  const before = checks;
  fireEvent.click(within(nav).getByRole("link", { name: "Health" }));
  await waitFor(() => expect(checks).toBe(before + 1));
  const close = await screen.findByRole("button", { name: "Close" });
  fireEvent.click(close);
  await waitFor(() => expect(window.location.hash).toBe("#/grid"));
  await new Promise((r) => setTimeout(r, 100));
  expect(checks).toBe(before + 1);
});

test("filters too narrow say so and Clear filters brings titles back; release starts out to stream and stays out of the address", async () => {
  const results = [dune];
  setup((url) => {
    if (url.pathname === "/api/wall") return json({ items: [] });
    if (url.pathname === "/api/downloads")
      return json({ paused: false, downloads: [] });
    if (url.pathname === "/api/health") return json(EMPTY_HEALTH);
    if (url.pathname === "/api/discover") {
      if (url.searchParams.get("decade"))
        return json({ results: [], page: 1, totalPages: 0 });
      return json({ results, page: 1, totalPages: 1 });
    }
    return json({ error: "nope" }, 404);
  }, "#/explore/discover?decade=1950&minScore=8");
  expect(
    await screen.findByText("No titles match these filters."),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
  await waitFor(() => expect(window.location.hash).toBe("#/explore/discover"));
  const list = await screen.findByRole("list", { name: "Discover results" });
  expect(within(list).getByRole("button")).toBeTruthy();

  let release = await screen.findByRole("combobox", { name: /, Release$/ });
  expect(release.textContent).toMatch(/Streaming now/);
  expect(release.hasAttribute("data-set")).toBe(false);
  fireEvent.click(release);
  const box = await screen.findByRole("listbox", { name: "Release" });
  expect(
    within(box)
      .getAllByRole("option")
      .map((o) => o.textContent),
  ).toEqual(["Streaming now", "Coming soon"]);
  fireEvent.click(within(box).getByRole("option", { name: "Coming soon" }));
  await waitFor(() =>
    expect(window.location.hash).toBe("#/explore/discover?release=upcoming"),
  );
  release = screen.getByRole("combobox", { name: /, Release$/ });
  expect(release.textContent).toMatch(/Coming soon/);
  expect(release.hasAttribute("data-set")).toBe(true);
});

test("a cell on disk wears no glyph or bar; a downloading one fills its ring and draws the byte bar", async () => {
  const onDisk = title({
    tmdbId: 30,
    kind: "movie",
    title: "Project Hail Mary",
    year: 2026,
    inLibrary: true,
    badge: { state: "downloaded", label: "Downloaded" },
  });
  const moving = title({
    tmdbId: 31,
    kind: "movie",
    title: "Interstellar",
    year: 2014,
    inLibrary: true,
    badge: { state: "downloading", label: "Downloading 40%", percent: 40 },
  });
  setup((url) => {
    if (url.pathname === "/api/wall")
      return json({
        items: [
          { source: "library", title: onDisk },
          { source: "library", title: moving },
        ],
      });
    if (url.pathname === "/api/downloads")
      return json({ paused: false, downloads: [] });
    return json({ error: "nope" }, 404);
  }, "#/grid");
  const list = await grid().findByRole("list", { name: "Library titles" });
  const still = await within(list).findByRole("button", {
    name: "Project Hail Mary (2026), Downloaded",
  });
  expect(still.querySelectorAll(".cell-dot, .meter")).toHaveLength(0);
  const active = await within(list).findByRole("button", {
    name: /^Interstellar \(2014\), Downloading/,
  });
  expect(active.querySelector(".cell-dot")?.getAttribute("data-state")).toBe(
    "downloading",
  );
  expect(active.querySelector(".state-dot")?.getAttribute("style")).toMatch(
    /--p: ?\d+/,
  );
  expect(active.querySelector(".meter i")?.getAttribute("style")).toMatch(
    /width: \d+(\.\d+)?%/,
  );
});

test("the search count lands in a status region already there, and the Posters and Library regions are named", async () => {
  setup((url) => {
    if (url.pathname === "/api/wall") return json({ items: [] });
    if (url.pathname === "/api/downloads")
      return json({ paused: false, downloads: [] });
    if (url.pathname === "/api/health") return json(EMPTY_HEALTH);
    return json({ error: "nope" }, 404);
  }, "#/");
  expect(await screen.findByRole("region", { name: "Posters" })).toBeTruthy();
  cleanup();
  window.location.hash = "";
  setup((url) => {
    if (url.pathname === "/api/wall") return json(wall);
    if (url.pathname === "/api/downloads")
      return json({ paused: false, downloads: [] });
    if (url.pathname === "/api/health") return json(EMPTY_HEALTH);
    if (url.pathname === "/api/search") return json({ results: [dune] });
    return json({ error: "nope" }, 404);
  }, "#/grid");
  expect(await screen.findByRole("region", { name: "Library" })).toBeTruthy();
  const handles = screen.getAllByRole("status");
  type("dune");
  const said = await waitFor(() => {
    const speaking = screen
      .getAllByRole("status")
      .filter((el) => /^\d+ results?$/.test(el.textContent ?? ""));
    expect(speaking).toHaveLength(1);
    return speaking[0];
  });
  expect(handles).toContain(said);
});

test("a title removed with its files kept leaves the grid and its counts, and comes back when a rescan adopts it again", async () => {
  const charlie: Title = {
    ...title({
      tmdbId: 13187,
      kind: "movie",
      title: "A Charlie Brown Christmas",
      year: 1965,
      inLibrary: true,
      badge: { state: "downloaded", label: "Downloaded" },
    }),
    seasons: [],
    historySummary: "Nothing tried yet.",
    history: [],
  };
  const series = title({
    tmdbId: 2,
    kind: "series",
    title: "House",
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
  setup(async (url, init) => {
    if (url.pathname === "/api/wall")
      return json({
        items: [
          { source: "library", title: charlie },
          { source: "library", title: series },
        ],
      });
    if (url.pathname === "/api/downloads")
      return json({ paused: false, downloads: [] });
    if (url.pathname === "/api/health") return json(EMPTY_HEALTH);
    if (url.pathname === `/api/titles/${charlie.id}` && init.method === "GET")
      return json(charlie);
    if (
      url.pathname === `/api/titles/${charlie.id}` &&
      init.method === "DELETE"
    ) {
      return new Response(null, { status: 204 });
    }
    if (url.pathname === "/api/library/rescan" && init.method === "POST")
      return json({
        titlesScanned: 22,
        adopted: 1,
        foundOnDisk: 0,
        missingOnDisk: 0,
        problems: 0,
      });
    return json({ error: "nope" }, 404);
  }, "#/grid");
  const tile = () =>
    grid().queryByRole("button", {
      name: /^A Charlie Brown Christmas \(1965\)/,
    });
  const movies = () =>
    within(screen.getByRole("group", { name: "Filter the library" })).getByRole(
      "button",
      { name: /^Movies, \d+$/ },
    );
  const all = () => screen.getByRole("combobox", { name: /^State: All, \d+$/ });
  const count = (el: HTMLElement) =>
    Number(/(\d+)$/.exec(el.getAttribute("aria-label")!)![1]);
  await waitFor(() => expect(tile()).not.toBeNull());
  const before = { movies: count(movies()), all: count(all()) };
  fireEvent.click(tile()!);
  const main = await screen.findByRole("main");
  fireEvent.click(within(main).getByRole("button", { name: "More actions" }));
  fireEvent.click(within(main).getByRole("button", { name: "Remove…" }));
  fireEvent.click(
    within(screen.getByRole("alertdialog")).getByRole("button", {
      name: "Remove “A Charlie Brown Christmas”",
    }),
  );
  await waitFor(() =>
    expect(document.querySelector(".toast")?.textContent).toMatch(
      /Its files are still on disk/,
    ),
  );
  await waitFor(() => expect(window.location.hash).toBe("#/grid"));
  expect(tile()).toBeNull();
  expect(movies().getAttribute("aria-label")).toBe(
    `Movies, ${before.movies - 1}`,
  );
  expect(all().getAttribute("aria-label")).toBe(
    `State: All, ${before.all - 1}`,
  );

  const nav = screen.getByRole("navigation", { name: "Pages" });
  fireEvent.click(within(nav).getByRole("link", { name: "Health" }));
  fireEvent.click(
    await screen.findByRole("button", { name: "Rescan library" }),
  );
  await waitFor(() =>
    expect(document.querySelector(".toast")?.textContent).toBe(
      "Rescanned 22 titles: 1 adopted.",
    ),
  );
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  await waitFor(() => expect(window.location.hash).toBe("#/grid"));
  expect(
    await grid().findByRole("button", {
      name: /^A Charlie Brown Christmas \(1965\)/,
    }),
  ).toBeTruthy();
});
