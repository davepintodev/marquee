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
import type { Badge, TitleSummary, Wall } from "./api/types";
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
