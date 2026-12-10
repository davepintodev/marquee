// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Title, TitleSummary } from "./api/types";
import { aboutOf } from "./fixtures";
import { json, setupApp, type Handler } from "./testkit";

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

const full = (t: TitleSummary): Title => ({
  ...t,
  seasons: [],
  historySummary: "",
  history: [],
});

function serve(): Handler {
  return (url) => {
    if (url.pathname === "/api/wall")
      return json({
        items: wallTitles.map((title) => ({ source: "library", title })),
      });
    if (/^\/api\/titles\/[^/]+\/about$/.test(url.pathname))
      return json(aboutOf());
    const one = /^\/api\/titles\/([^/]+)$/.exec(url.pathname);
    const t = wallTitles.find((x) => x.id === one?.[1]);
    if (t) return json(full(t));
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
