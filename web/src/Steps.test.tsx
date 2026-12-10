// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Title, TitleSummary } from "./api/types";
import { aboutOf, rels } from "./fixtures";
import { json, setupApp, type Handler, chooseRelease } from "./testkit";

const summary = (
  tmdbId: number,
  kind: "movie" | "series",
  title: string,
  inLibrary = true,
): TitleSummary => ({
  id: `${kind}-${tmdbId}`,
  tmdbId,
  kind,
  title,
  year: 2020,
  overview: "",
  posterPath: `/api/images/poster/${kind}-${tmdbId}`,
  backdropPath: `/api/images/backdrop/${kind}-${tmdbId}`,
  inLibrary,
  ...(inLibrary
    ? { monitored: true, badge: { state: "downloaded", label: "Downloaded" } }
    : {}),
});

const alien = summary(1, "movie", "Alien");
const blade = summary(2, "series", "Blade Runner Series");
const cube = summary(3, "movie", "Cube");
const dune = summary(4, "movie", "Dune");
const wallTitles = [alien, blade, cube, dune];
const stray = summary(7, "movie", "Stray", false);
const trending = [summary(5, "movie", "Heat", false), stray];

const full = (t: TitleSummary): Title => ({
  ...t,
  seasons: [],
  historySummary: "",
  history: [],
});

function serve(): Handler {
  const everyone = [...wallTitles, ...trending];
  return (url, init) => {
    if (url.pathname === "/api/wall")
      return json({
        items: wallTitles.map((title) => ({ source: "library", title })),
      });
    if (url.pathname === "/api/explore")
      return json({
        shelves: [
          {
            id: "trending",
            label: "Trending this week",
            reason: "Popular",
            items: trending,
          },
          {
            id: "other",
            label: "Another shelf",
            reason: "More",
            items: [summary(6, "movie", "Ran", false), stray],
          },
        ],
      });
    if (/^\/api\/titles\/[^/]+\/releases$/.test(url.pathname))
      return json(rels);
    const about = /^\/api\/titles\/([^/]+)\/about$/.exec(url.pathname);
    if (about)
      return json(
        aboutOf({
          trailerKey: "abc123",
          similar: about[1] === "movie-1" ? [trending[0], stray] : [],
        }),
      );
    const one = /^\/api\/titles\/([^/]+)$/.exec(url.pathname);
    const t = everyone.find((x) => x.id === one?.[1]);
    if (one && t && init.method === "GET")
      return json(
        t.inLibrary ? full(t) : { error: "nope" },
        t.inLibrary ? 200 : 404,
      );
    return json({ error: "nope" }, 404);
  };
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.location.hash = "";
});

const tile = async (name: string) =>
  within(await screen.findByRole("list", { name: "Library titles" })).getByRole(
    "button",
    { name: new RegExp(`^${name.replace(/[()]/g, "\\$&")}`) },
  );
const heading = (name: string) =>
  screen.findByRole("heading", { name, level: 1 });
const press = (key: string, target: Element | Window = window) =>
  fireEvent.keyDown(target, { key });

test("a swipe on a phone steps: left for the next title, right for the previous one", async () => {
  setupApp(serve(), "#/grid");
  fireEvent.click(await tile("Blade Runner Series (2020)"));
  await heading("Blade Runner Series");
  const page = () => screen.getByRole("main");
  const swipe = (from: number, to: number, dy = 10) => {
    fireEvent.touchStart(page(), {
      touches: [{ clientX: from, clientY: 200 }],
    });
    fireEvent.touchEnd(page(), {
      changedTouches: [{ clientX: to, clientY: 200 + dy }],
    });
  };

  swipe(300, 120);
  await heading("Cube");
  swipe(100, 300);
  await heading("Blade Runner Series");
  swipe(300, 120, 200);
  swipe(300, 280);
  expect(window.location.hash).toBe("#/title/series-2");
});

test("arrow keys in a text field or the real release list move its cursor and the page stays", async () => {
  setupApp(serve(), "#/grid");
  fireEvent.click(await tile("Alien (2020)"));
  await heading("Alien");
  const page = screen.getByRole("main");
  const field = document.createElement("textarea");
  page.append(field);
  await chooseRelease();
  const control = await waitFor(() => {
    const c = document.querySelector<HTMLElement>(".rl button");
    if (!c) throw new Error("the release list is not open yet");
    return c;
  });

  control.focus();
  press("ArrowRight", control);
  press("ArrowLeft", control);
  press("ArrowRight", field);
  expect(window.location.hash).toBe("#/title/movie-1");

  press("ArrowRight", page);
  await heading("Blade Runner Series");
});

test("Back after stepping to a title that is on two shelves returns to the shelf the owner opened from", async () => {
  setupApp(serve(), "#/explore");
  const other = within(
    await screen.findByRole("list", { name: "Another shelf" }),
  );
  fireEvent.click(other.getByRole("button", { name: "Ran (2020)" }));
  await heading("Ran");
  press("ArrowRight");
  await heading("Stray");

  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  await waitFor(() => expect(window.location.hash).toBe("#/explore"));
  await waitFor(() =>
    expect(document.activeElement?.getAttribute("data-tid")).toBe("movie-7"),
  );
  expect(
    document.activeElement?.closest("[aria-label='Another shelf']"),
  ).toBeTruthy();
});
