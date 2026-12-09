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
import type { DiscoverPage, TitleSummary } from "./api/types";
import { parseFilters, searchOf, switchKind } from "./discover";
import { json, setupApp } from "./testkit";

const summary = (tmdbId: number, title: string): TitleSummary => ({
  id: `movie-${tmdbId}`,
  tmdbId,
  kind: "movie",
  title,
  year: 2022,
  overview: "",
  posterPath: `/api/images/poster/movie-${tmdbId}`,
  backdropPath: `/api/images/backdrop/movie-${tmdbId}`,
  inLibrary: false,
});

const alien = summary(1, "Alien");
const heat = summary(2, "Heat");
const ran = summary(3, "Ran");
const jaws = summary(4, "Jaws");

let observers: ((hit: boolean) => void)[] = [];

class FakeObserver {
  constructor(private cb: IntersectionObserverCallback) {}
  observe() {
    observers.push((hit) =>
      this.cb(
        [{ isIntersecting: hit } as IntersectionObserverEntry],
        this as unknown as IntersectionObserver,
      ),
    );
  }
  disconnect() {}
  unobserve() {}
  takeRecords() {
    return [];
  }
}

const reachEnd = () =>
  act(() => {
    observers.at(-1)?.(true);
  });

beforeEach(() => {
  observers = [];
  vi.stubGlobal("IntersectionObserver", FakeObserver);
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.location.hash = "";
});

type Pages = (q: URLSearchParams) => DiscoverPage;

function serve(pages: Pages, asked: URLSearchParams[] = []) {
  return (url: URL) => {
    if (url.pathname === "/api/wall") return json({ items: [] });
    if (url.pathname === "/api/explore") return json({ shelves: [] });
    if (url.pathname === "/api/discover") {
      asked.push(url.searchParams);
      return json(pages(url.searchParams));
    }
    const m = /^\/api\/titles\/(movie-\d+)$/.exec(url.pathname);
    const t = [alien, heat, ran, jaws].find((x) => x.id === m?.[1]);
    if (t) return json({ ...t, seasons: [], historySummary: "", history: [] });
    return json({ error: "nope" }, 404);
  };
}

const onePage: Pages = () => ({
  results: [alien, heat],
  page: 1,
  totalPages: 1,
});

const grid = () => screen.findByRole("list", { name: "Discover results" });
const filters = () =>
  within(screen.getByRole("group", { name: "Discover filters" }));
const kinds = () =>
  within(screen.getByRole("group", { name: "Movies or series" }));
const pick = (name: string) =>
  filters().getByRole("combobox", { name: new RegExp(`, ${name}$`) });
const choose = (filter: string, option: string) => {
  fireEvent.click(pick(filter));
  fireEvent.click(
    within(screen.getByRole("listbox", { name: filter })).getByRole("option", {
      name: option,
    }),
  );
};
const posters = async () =>
  within(await grid())
    .getAllByRole("button")
    .map((b) => b.getAttribute("aria-label"));

test("Discover opens from the shelves with its filter strip and a poster grid", async () => {
  setupApp(serve(onePage), "#/explore");
  fireEvent.click(await screen.findByRole("button", { name: "Discover" }));

  expect(await posters()).toEqual(["Alien (2022)", "Heat (2022)"]);
  expect(window.location.hash).toBe("#/explore/discover");
  expect(
    kinds()
      .getByRole("button", { name: "Movies" })
      .getAttribute("aria-pressed"),
  ).toBe("true");
  expect(pick("Genre").textContent).toBe("Any genre");
  expect(pick("Genre").getAttribute("aria-label")).toBe("Any genre, Genre");
});

test("a changed filter asks again and lives in the hash, through reload and a title's Back", async () => {
  const asked: URLSearchParams[] = [];
  setupApp(
    serve(
      (q) => ({
        results: q.get("genre") === "comedy" ? [ran] : [alien, heat],
        page: 1,
        totalPages: 1,
      }),
      asked,
    ),
    "#/explore/discover",
  );
  await grid();

  choose("Genre", "Comedy");
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(document.activeElement).toBe(pick("Genre"));
  await waitFor(async () => expect(await posters()).toEqual(["Ran (2022)"]));
  expect(window.location.hash).toBe("#/explore/discover?genre=comedy");
  expect(asked.at(-1)?.get("genre")).toBe("comedy");

  fireEvent.click(
    within(await grid()).getByRole("button", { name: "Ran (2022)" }),
  );
  await screen.findByRole("heading", { name: "Ran", level: 1 });
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  await waitFor(() =>
    expect(window.location.hash).toBe("#/explore/discover?genre=comedy"),
  );
  expect(pick("Genre").textContent).toBe("Comedy");

  cleanup();
  asked.length = 0;
  setupApp(
    serve(() => ({ results: [ran], page: 1, totalPages: 1 }), asked),
    "#/explore/discover?genre=comedy",
  );
  expect(await posters()).toEqual(["Ran (2022)"]);
  expect(asked[0]?.get("genre")).toBe("comedy");
});

test("the end of the grid loads the next page, and a title on two pages shows once", async () => {
  const asked: URLSearchParams[] = [];
  setupApp(
    serve(
      (q) =>
        q.get("page") === "2"
          ? { results: [heat, ran], page: 2, totalPages: 2 }
          : { results: [alien, heat], page: 1, totalPages: 2 },
      asked,
    ),
    "#/explore/discover",
  );
  expect(await posters()).toEqual(["Alien (2022)", "Heat (2022)"]);

  reachEnd();
  await waitFor(async () =>
    expect(await posters()).toEqual([
      "Alien (2022)",
      "Heat (2022)",
      "Ran (2022)",
    ]),
  );
  expect(asked.map((q) => q.get("page"))).toEqual(["1", "2"]);
  reachEnd();
  expect(asked).toHaveLength(2);
});

test("release is a list that starts out to stream and keeps that out of the hash", async () => {
  const asked: URLSearchParams[] = [];
  setupApp(serve(onePage, asked), "#/explore/discover");
  await grid();
  expect(pick("Release").textContent).toBe("Streaming now");
  expect(asked[0]?.get("release")).toBeNull();
  expect(pick("Release").hasAttribute("data-set")).toBe(false);

  fireEvent.click(pick("Release"));
  const options = within(screen.getByRole("listbox", { name: "Release" }))
    .getAllByRole("option")
    .map((o) => o.textContent);
  expect(options).toEqual(["Streaming now", "Coming soon"]);
  fireEvent.click(screen.getByRole("option", { name: "Coming soon" }));
  await waitFor(() => expect(asked.at(-1)?.get("release")).toBe("upcoming"));
  expect(window.location.hash).toBe("#/explore/discover?release=upcoming");
  expect(pick("Release").hasAttribute("data-set")).toBe(true);

  choose("Release", "Streaming now");
  await waitFor(() => expect(window.location.hash).toBe("#/explore/discover"));
});

test("switching kind keeps the filters, matching runtime and genre, and back again restores a dropped one", async () => {
  const asked: URLSearchParams[] = [];
  setupApp(
    serve(onePage, asked),
    "#/explore/discover?genre=horror&decade=2010&maxRuntime=90&minScore=7&language=ja&release=upcoming",
  );
  await grid();

  fireEvent.click(kinds().getByRole("button", { name: "Series" }));
  await waitFor(() =>
    expect(window.location.hash).toBe(
      "#/explore/discover?kind=series&decade=2010&maxRuntime=30&minScore=7&language=ja&release=upcoming",
    ),
  );
  expect(pick("Runtime").textContent).toBe("Under 30 min");
  expect(pick("Release").textContent).toBe("Coming soon");
  await waitFor(() => expect(asked.at(-1)?.get("kind")).toBe("series"));
  fireEvent.click(pick("Genre"));
  const genres = within(screen.getByRole("listbox", { name: "Genre" }));
  expect(genres.getByRole("option", { name: "Comedy" })).toBeTruthy();
  expect(genres.queryByRole("option", { name: "Horror" })).toBeNull();
  fireEvent.keyDown(pick("Genre"), { key: "Escape" });

  fireEvent.click(kinds().getByRole("button", { name: "Movies" }));
  await waitFor(() =>
    expect(window.location.hash).toBe(
      "#/explore/discover?genre=horror&decade=2010&maxRuntime=90&minScore=7&language=ja&release=upcoming",
    ),
  );

  fireEvent.click(kinds().getByRole("button", { name: "Series" }));
  choose("Score", "Score 8+");
  fireEvent.click(kinds().getByRole("button", { name: "Movies" }));
  await waitFor(() =>
    expect(window.location.hash).toBe(
      "#/explore/discover?decade=2010&maxRuntime=90&minScore=8&language=ja&release=upcoming",
    ),
  );
});

test("a filter's list answers the keyboard, and Esc closes only the list", async () => {
  const asked: URLSearchParams[] = [];
  setupApp(serve(onePage, asked), "#/explore/discover?minScore=7");
  await grid();
  const score = pick("Score");
  expect(score.textContent).toBe("Score 7+");

  score.focus();
  fireEvent.keyDown(score, { key: "ArrowDown" });
  const list = screen.getByRole("listbox", { name: "Score" });
  const selected = within(list).getByRole("option", { selected: true });
  expect(selected.textContent).toBe("Score 7+");
  expect(score.getAttribute("aria-activedescendant")).toBe(selected.id);

  fireEvent.keyDown(score, { key: "Escape" });
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(window.location.hash).toBe("#/explore/discover?minScore=7");
  expect(document.activeElement).toBe(score);

  fireEvent.keyDown(score, { key: "Enter" });
  fireEvent.keyDown(score, { key: "ArrowDown" });
  fireEvent.keyDown(score, { key: "Enter" });
  await waitFor(() => expect(asked.at(-1)?.get("minScore")).toBe("8"));
  expect(window.location.hash).toBe("#/explore/discover?minScore=8");
  expect(pick("Score").textContent).toBe("Score 8+");

  fireEvent.keyDown(pick("Score"), { key: "a" });
  fireEvent.keyDown(pick("Score"), { key: "Enter" });
  await waitFor(() => expect(window.location.hash).toBe("#/explore/discover"));

  fireEvent.click(pick("Language"));
  fireEvent.pointerDown(document.body);
  expect(screen.queryByRole("listbox")).toBeNull();
});

test("filters too narrow say so and offer to clear them", async () => {
  const asked: URLSearchParams[] = [];
  setupApp(
    serve(
      (q) =>
        q.get("decade")
          ? { results: [], page: 1, totalPages: 0 }
          : { results: [alien], page: 1, totalPages: 1 },
      asked,
    ),
    "#/explore/discover?decade=1950&minScore=8",
  );
  expect(
    await screen.findByText("No titles match these filters."),
  ).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
  expect(await posters()).toEqual(["Alien (2022)"]);
  expect(window.location.hash).toBe("#/explore/discover");
});

test("a poster opened from Discover steps through the Discover results", async () => {
  setupApp(
    serve(() => ({ results: [alien, heat, jaws], page: 1, totalPages: 1 })),
    "#/explore/discover",
  );
  fireEvent.click(
    within(await grid()).getByRole("button", { name: "Heat (2022)" }),
  );
  await screen.findByRole("heading", { name: "Heat", level: 1 });
  expect(
    screen
      .getByRole("button", { name: /^Previous title/ })
      .getAttribute("aria-label"),
  ).toBe("Previous title: Alien");

  fireEvent.click(screen.getByRole("button", { name: /^Next title/ }));
  await screen.findByRole("heading", { name: "Jaws", level: 1 });
});

test("a failed first page shows the error with a way to retry", async () => {
  let fail = true;
  setupApp(
    (url: URL) =>
      url.pathname === "/api/discover" && fail
        ? json({ error: "TMDB is not answering; try again shortly" }, 502)
        : serve(onePage)(url),
    "#/explore/discover",
  );
  expect(
    await screen.findByText("TMDB is not answering; try again shortly"),
  ).toBeTruthy();
  fail = false;
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await posters()).toEqual(["Alien (2022)", "Heat (2022)"]);
});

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
