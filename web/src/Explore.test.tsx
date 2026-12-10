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

test("a typed #/explore opens Explore as the current place, even before the library has a title", async () => {
  setupApp(serve(), "#/explore");

  await row("Trending this week");
  expect(current()).toEqual(["Explore"]);
});

test("a title added from its page is on no shelf when the owner is back", async () => {
  setupApp(serve(), "#/explore");
  const trending = within(await row("Trending this week"));
  fireEvent.click(trending.getByRole("button", { name: "Severance (2022)" }));
  await screen.findByRole("heading", { name: "Severance", level: 1 });

  fireEvent.click(await screen.findByRole("button", { name: "Add" }));
  await screen.findByRole("button", { name: "Searching…" });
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

  expect(await screen.findByText(/explore is empty/i)).toBeTruthy();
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
