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
import { json, setupApp } from "./testkit";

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

const strip = () =>
  within(screen.getByRole("group", { name: /filter the library/i }));

test("Explore is the second chip of the library strip, with no count, and the header has no Explore link", async () => {
  setupApp(serve(withHouse), "#/grid");

  await screen.findByRole("group", { name: /filter the library/i });
  expect(
    strip()
      .getAllByRole("button")
      .map((b) => b.textContent),
  ).toEqual(["Library1", "Explore", "Downloading0", "Missing0"]);
  const nav = within(screen.getByRole("navigation", { name: "Pages" }));
  expect(nav.getAllByRole("link").map((a) => a.textContent)).toEqual([
    "Activity",
    "Health",
    "Settings",
  ]);
});

test("the Explore chip opens the shelves, hides the All, Movies, Series choice, and Library brings both back", async () => {
  setupApp(serve(withHouse), "#/grid");
  await screen.findByRole("group", { name: /filter the library/i });
  expect(
    screen.getByRole("group", { name: /movies and series/i }),
  ).toBeTruthy();

  fireEvent.click(strip().getByRole("button", { name: "Explore" }));

  await row("Trending this week");
  expect(window.location.hash).toBe("#/explore");
  expect(
    strip()
      .getByRole("button", { name: "Explore" })
      .getAttribute("aria-pressed"),
  ).toBe("true");
  expect(
    screen.queryByRole("group", { name: /movies and series/i }),
  ).toBeNull();

  fireEvent.click(strip().getByRole("button", { name: /^library/i }));
  await waitFor(() => expect(window.location.hash).toBe("#/grid"));
  expect(
    screen.getByRole("group", { name: /movies and series/i }),
  ).toBeTruthy();
  expect(screen.queryByRole("list", { name: "Trending this week" })).toBeNull();
});

test("a typed #/explore opens Explore with its chip pressed, even before the library has a title", async () => {
  setupApp(serve(), "#/explore");

  await row("Trending this week");
  expect(
    strip()
      .getByRole("button", { name: "Explore" })
      .getAttribute("aria-pressed"),
  ).toBe("true");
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
  await screen.findByRole("button", { name: /^(Episodes|Releases)$/ });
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

  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toMatch(/tmdb is down/i);
  expect(document.querySelector(".explore[aria-busy='true']")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await row("Trending this week");
  expect(screen.queryByRole("alert")).toBeNull();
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
