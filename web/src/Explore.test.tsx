// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Explore, Title, TitleSummary } from "./api/types";
import { json, setupApp, findSaid, querySaid } from "./testkit";

const summary = (
  tmdbId: number,
  kind: "movie" | "series",
  title: string,
): TitleSummary => ({
  id: `${kind}-${tmdbId}`,
  tmdbId,
  kind,
  title,
  year: 2022,
  overview: "",
  posterPath: `/api/images/poster/${kind}-${tmdbId}`,
  backdropPath: `/api/images/backdrop/${kind}-${tmdbId}`,
  inLibrary: false,
});

const dune = summary(1, "movie", "Dune");
const severance = summary(2, "series", "Severance");
const andor = summary(3, "series", "Andor");

const shelves: Explore = {
  shelves: [
    {
      id: "trending",
      label: "Trending this week",
      reason: "What everyone is watching right now",
      items: [dune, severance, andor],
    },
    {
      id: "acclaimed",
      label: "Acclaimed you don't have",
      reason: "Top rated, with many votes",
      items: [severance],
    },
  ],
};

const added = (t: TitleSummary): Title => ({
  ...t,
  inLibrary: true,
  monitored: true,
  badge: { state: "searching", label: "Searching" },
  seasons: [],
  historySummary: "Nothing tried yet.",
  history: [],
});

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.location.hash = "";
});

function serve(over?: (url: URL, init: Request) => Response | undefined) {
  return (url: URL, init: Request) => {
    const special = over?.(url, init);
    if (special) return special;
    if (url.pathname === "/api/wall") return json({ items: [] });
    if (url.pathname === "/api/explore") return json(shelves);
    if (init.method === "POST" && url.pathname === "/api/titles")
      return json(added(severance), 201);
    if (url.pathname === "/api/titles/series-2")
      return json({
        ...severance,
        seasons: [],
        historySummary: "",
        history: [],
      });
    if (url.pathname === "/api/titles/movie-1")
      return json({ ...dune, seasons: [], historySummary: "", history: [] });
    return json({ error: "nope" }, 404);
  };
}

const row = (name: string) => screen.findByRole("list", { name });

const house: TitleSummary = {
  ...summary(9, "series", "House"),
  inLibrary: true,
  monitored: true,
  badge: { state: "downloaded", label: "Downloaded" },
};
const withHouse = (url: URL) =>
  url.pathname === "/api/wall"
    ? json({ items: [{ source: "library", title: house }] })
    : undefined;

const places = () => within(screen.getByRole("group", { name: "Show" }));
const place = (name: RegExp) => places().getByRole("button", { name });
const current = () =>
  places()
    .getAllByRole("button")
    .filter((b) => b.getAttribute("aria-current") === "page")
    .map((b) => b.textContent);
const filtering = () =>
  screen.queryByRole("group", { name: /filter the library/i });

test("Explore is the second half of the library switch, with no count, and the header has no Explore link", async () => {
  setupApp(serve(withHouse), "#/grid");

  await screen.findByRole("group", { name: "Show" });
  expect(
    places()
      .getAllByRole("button")
      .map((b) => b.textContent),
  ).toEqual(["Library 1", "Explore"]);
  expect(current()).toEqual(["Library 1"]);
  const nav = within(screen.getByRole("navigation", { name: "Pages" }));
  expect(
    nav.getAllByRole("link").map((a) => a.getAttribute("aria-label")),
  ).toEqual(["Activity", "Health", "Settings"]);
});

test("Explore's controls take the library filters' place, and Library brings the filters back", async () => {
  setupApp(serve(withHouse), "#/grid");
  await screen.findByRole("group", { name: /filter the library/i });

  fireEvent.click(place(/^explore/i));

  await row("Trending this week");
  expect(window.location.hash).toBe("#/explore");
  expect(current()).toEqual(["Explore"]);
  expect(filtering()).toBeNull();
  const strip = within(document.querySelector<HTMLElement>(".libstrip")!);
  expect(
    ["Shelves", "Discover", "Movies", "Series"].map((name) =>
      strip.getByRole("button", { name }).getAttribute("aria-pressed"),
    ),
  ).toEqual(["true", "false", "false", "false"]);

  fireEvent.click(place(/^library/i));
  await waitFor(() => expect(window.location.hash).toBe("#/grid"));
  expect(filtering()).toBeTruthy();
  expect(screen.queryByRole("group", { name: "Explore by" })).toBeNull();
  expect(screen.queryByRole("list", { name: "Trending this week" })).toBeNull();
});

test("a typed #/explore opens Explore as the current place, even before the library has a title", async () => {
  setupApp(serve(), "#/explore");

  await row("Trending this week");
  expect(current()).toEqual(["Explore"]);
});

test("Movies or Series narrows the shelves, a second press brings both back, and Discover opens on that kind", async () => {
  setupApp(serve(), "#/explore");
  await row("Trending this week");
  const posters = () =>
    within(screen.getByRole("list", { name: "Trending this week" }))
      .getAllByRole("button")
      .map((b) => b.getAttribute("aria-label"));

  fireEvent.click(screen.getByRole("button", { name: "Movies" }));
  expect(posters()).toEqual(["Dune (2022)"]);
  expect(
    screen.queryByRole("list", { name: "Acclaimed you don't have" }),
  ).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Movies" }));
  expect(await row("Acclaimed you don't have")).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "Series" }));
  fireEvent.click(screen.getByRole("button", { name: "Discover" }));
  await waitFor(() =>
    expect(window.location.hash).toBe("#/explore/discover?kind=series"),
  );
});

test("each shelf is a row under its label and its reason line", async () => {
  setupApp(serve(), "#/explore");

  const trending = await row("Trending this week");
  expect(
    screen.getByRole("heading", { name: "Trending this week", level: 2 }),
  ).toBeTruthy();
  expect(screen.getByText("What everyone is watching right now")).toBeTruthy();
  expect(
    within(trending)
      .getAllByRole("button")
      .map((b) => b.getAttribute("aria-label")),
  ).toEqual(["Dune (2022)", "Severance (2022)", "Andor (2022)"]);
  const acclaimed = await row("Acclaimed you don't have");
  expect(within(acclaimed).getAllByRole("button")).toHaveLength(1);
});

test("the arrow keys walk a row from poster to poster", async () => {
  setupApp(serve(), "#/explore");
  const trending = within(await row("Trending this week"));
  const [first, second, third] = trending.getAllByRole("button");

  first.focus();
  fireEvent.keyDown(first, { key: "ArrowRight" });
  expect(document.activeElement).toBe(second);
  fireEvent.keyDown(second, { key: "ArrowRight" });
  expect(document.activeElement).toBe(third);
  fireEvent.keyDown(third, { key: "ArrowRight" });
  expect(document.activeElement).toBe(third);
  fireEvent.keyDown(third, { key: "ArrowLeft" });
  expect(document.activeElement).toBe(second);
});

test("a row's own buttons scroll it a page sideways", async () => {
  setupApp(serve(), "#/explore");
  const trending = await row("Trending this week");
  const scrollBy = vi.fn();
  trending.scrollBy = scrollBy;
  Object.defineProperty(trending, "clientWidth", { value: 500 });
  Object.defineProperty(trending, "scrollWidth", { value: 2000 });
  fireEvent.scroll(trending);

  fireEvent.click(
    screen.getByRole("button", { name: "Scroll Trending this week right" }),
  );

  expect(scrollBy).toHaveBeenCalledWith(
    expect.objectContaining({ left: expect.any(Number) }),
  );
  expect(scrollBy.mock.calls[0][0].left).toBeGreaterThan(0);
});

test("a poster opens the title page itself, and Back returns to that poster on Explore", async () => {
  setupApp(serve(), "#/explore");
  const trending = within(await row("Trending this week"));

  fireEvent.click(trending.getByRole("button", { name: "Severance (2022)" }));

  await screen.findByRole("heading", { name: "Severance", level: 1 });
  expect(window.location.hash).toBe("#/title/series-2");

  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  await waitFor(() => expect(window.location.hash).toBe("#/explore"));
  await waitFor(() =>
    expect(document.activeElement?.getAttribute("aria-label")).toBe(
      "Severance (2022)",
    ),
  );
  expect(
    document.activeElement?.closest("[aria-label='Trending this week']"),
  ).toBeTruthy();
  expect(
    screen.queryByRole("heading", { name: "Severance", level: 1 }),
  ).toBeNull();
});

test("a title added from its page is on no shelf when the owner is back", async () => {
  setupApp(serve(), "#/explore");
  const trending = within(await row("Trending this week"));
  fireEvent.click(trending.getByRole("button", { name: "Severance (2022)" }));
  await screen.findByRole("heading", { name: "Severance", level: 1 });

  fireEvent.click(await screen.findByRole("button", { name: "Add & monitor" }));
  await screen.findByRole("button", { name: "Search now" });
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  await waitFor(() => expect(window.location.hash).toBe("#/explore"));

  const back = within(await row("Trending this week"));
  expect(back.queryByRole("button", { name: /severance/i })).toBeNull();
  expect(back.getAllByRole("button")).toHaveLength(2);
  expect(
    screen.queryByRole("list", { name: "Acclaimed you don't have" }),
  ).toBeNull();
  expect(
    screen.queryByRole("heading", { name: "Acclaimed you don't have" }),
  ).toBeNull();
});

test("while Explore loads there are skeleton rows, and a failure shows the usual error with a way to retry", async () => {
  let attempts = 0;
  setupApp(
    serve((url) => {
      if (url.pathname !== "/api/explore") return undefined;
      attempts += 1;
      return attempts === 1 ? json({ error: "TMDB is down" }, 500) : undefined;
    }),
    "#/explore",
  );

  expect(document.querySelector("[aria-busy='true'] .sk")).toBeTruthy();
  expect(screen.getByText("Loading Explore")).toBeTruthy();

  const alert = await findSaid("alert");
  expect(alert.textContent).toMatch(/tmdb is down/i);
  expect(document.querySelector(".shelves[aria-busy='true']")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await row("Trending this week");
  expect(querySaid("alert")).toBeNull();
});

test("a service with nothing to show says so", async () => {
  setupApp(
    serve((url) =>
      url.pathname === "/api/explore" ? json({ shelves: [] }) : undefined,
    ),
    "#/explore",
  );

  expect(await screen.findByText(/nothing to explore/i)).toBeTruthy();
});

const intoTheApp = async () => {
  fireEvent.click(
    await screen.findByRole("button", { name: /what are we watching/i }),
  );
};

test("Library from an Explore entered from the front wall shows the library, not the wall", async () => {
  setupApp(serve(withHouse), "#/grid");
  await screen.findByRole("group", { name: "Show" });
  fireEvent.click(place(/^explore/i));
  await row("Trending this week");
  fireEvent.click(screen.getByRole("link", { name: /marquee/i }));
  await waitFor(() => expect(window.location.hash).toBe("#/"));
  await intoTheApp();
  await waitFor(() => expect(window.location.hash).toBe("#/explore"));

  fireEvent.click(place(/^library/i));

  await waitFor(() => expect(window.location.hash).toBe("#/grid"));
  await new Promise((r) => setTimeout(r, 50));
  expect(window.location.hash).toBe("#/grid");
  expect(current()).toEqual(["Library 1"]);
});

test("Library from an Explore reached from the grid steps back, so browser Back does not return to Explore", async () => {
  setupApp(serve(withHouse), "#/grid");
  await screen.findByRole("group", { name: "Show" });
  const back = vi.spyOn(window.history, "back");
  fireEvent.click(place(/^explore/i));
  await row("Trending this week");

  fireEvent.click(place(/^library/i));

  await waitFor(() => expect(window.location.hash).toBe("#/grid"));
  expect(back).toHaveBeenCalledTimes(1);
});
