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
import { aboutOf } from "./fixtures";
import { json, setupApp, findSaid, askToRemove } from "./testkit";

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
const house: TitleSummary = {
  ...summary(9, "series", "House"),
  inLibrary: true,
  monitored: true,
  badge: { state: "downloaded", label: "Downloaded" },
};

const shelves = (hidden: ReadonlySet<string>): Explore => ({
  shelves: [
    {
      id: "trending" as const,
      label: "Trending this week",
      reason: "What everyone is watching right now",
      items: [dune, severance].filter((t) => !hidden.has(t.id)),
    },
    {
      id: "acclaimed" as const,
      label: "Acclaimed you don't have",
      reason: "Top rated, with many votes",
      items: [severance].filter((t) => !hidden.has(t.id)),
    },
  ].filter((s) => s.items.length > 0),
});

const full = (t: TitleSummary): Title => ({
  ...t,
  seasons: [],
  historySummary: "",
  history: [],
});

function serve() {
  const hidden = new Set<string>();
  return (url: URL, init: Request) => {
    const mark = url.pathname.match(/^\/api\/titles\/([^/]+)\/not-interested$/);
    if (mark && init.method === "PUT") {
      hidden.add(mark[1]);
      return new Response(null, { status: 204 });
    }
    if (mark && init.method === "DELETE") {
      hidden.delete(mark[1]);
      return new Response(null, { status: 204 });
    }
    if (url.pathname === "/api/wall")
      return json({
        items: [
          { source: "library", title: house },
          { source: "trending", title: severance },
        ],
      });
    if (url.pathname === "/api/explore") return json(shelves(hidden));
    for (const t of [dune, severance, house]) {
      if (url.pathname === `/api/titles/${t.id}/about`)
        return json(
          aboutOf({ notInterested: hidden.has(t.id) && !t.inLibrary }),
        );
      if (url.pathname === `/api/titles/${t.id}` && init.method === "GET")
        return t.inLibrary ? json(full(t)) : json({ error: "nope" }, 404);
    }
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

const row = (name: string) => screen.findByRole("list", { name });

async function openSeveranceFromExplore() {
  const trending = within(await row("Trending this week"));
  fireEvent.click(trending.getByRole("button", { name: "Severance (2022)" }));
  await screen.findByRole("heading", { name: "Severance", level: 1 });
}

test("Not interested sends the mark and keeps the page open, with the title gone from every shelf and the toast offering Undo", async () => {
  const { writes } = setupApp(serve(), "#/explore");
  await openSeveranceFromExplore();

  fireEvent.click(
    await screen.findByRole("button", { name: "Not interested" }),
  );

  const toast = await findSaid("status");
  expect(writes).toContainEqual({
    method: "PUT",
    path: "/api/titles/series-2/not-interested",
    body: undefined,
  });
  expect(window.location.hash).toBe("#/title/series-2");
  expect(toast.textContent).toContain("Severance");
  expect(toast.textContent).toContain("Undo is available");
  expect(within(toast).getByRole("button", { name: "Undo" })).toBeTruthy();
  window.location.hash = "#/explore";
  const trending = within(await row("Trending this week"));
  expect(trending.queryByRole("button", { name: /severance/i })).toBeNull();
  expect(
    screen.queryByRole("list", { name: "Acclaimed you don't have" }),
  ).toBeNull();
});

test("Not interested chosen from the open More menu keeps the page open", async () => {
  setupApp(serve(), "#/explore");
  await openSeveranceFromExplore();

  fireEvent.click(screen.getByRole("button", { name: "More actions" }));
  fireEvent.click(screen.getByRole("button", { name: "Not interested" }));

  await findSaid("status");
  expect(window.location.hash).toBe("#/title/series-2");
  expect(
    screen.getByRole("heading", { name: "Severance", level: 1 }),
  ).toBeTruthy();
});

test("Undo in the toast sends the removal and the title is back on every shelf", async () => {
  const { writes } = setupApp(serve(), "#/explore");
  await openSeveranceFromExplore();
  fireEvent.click(
    await screen.findByRole("button", { name: "Not interested" }),
  );
  const undo = within(await findSaid("status")).getByRole("button", {
    name: "Undo",
  });
  window.location.hash = "#/explore";
  fireEvent.click(undo);

  await waitFor(() =>
    expect(writes).toContainEqual({
      method: "DELETE",
      path: "/api/titles/series-2/not-interested",
      body: undefined,
    }),
  );
  const trending = within(await row("Trending this week"));
  await waitFor(() =>
    expect(
      trending.getByRole("button", { name: "Severance (2022)" }),
    ).toBeTruthy(),
  );
  const acclaimed = within(await row("Acclaimed you don't have"));
  expect(
    acclaimed.getByRole("button", { name: "Severance (2022)" }),
  ).toBeTruthy();
});

test("a title marked earlier says so on its page when opened by its address, and offers to undo it", async () => {
  const world = serve();
  const first = setupApp(world, "#/explore");
  await openSeveranceFromExplore();
  fireEvent.click(
    await screen.findByRole("button", { name: "Not interested" }),
  );
  await findSaid("status");
  cleanup();
  first.writes.length = 0;

  setupApp(world, "#/title/series-2");
  await screen.findByRole("heading", { name: "Severance", level: 1 });

  expect(await screen.findByText(/not interested/i)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Not interested" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  expect(
    await screen.findByRole("button", { name: "Not interested" }),
  ).toBeTruthy();
});

test("a title in the library has no Not interested action", async () => {
  setupApp(serve(), "#/title/series-9");
  await screen.findByRole("heading", { name: "House", level: 1 });
  await screen.findByRole("button", { name: "Recheck files" });
  expect(screen.queryByRole("button", { name: "Not interested" })).toBeNull();
});

test("a refused mark says so on the page and leaves the title on the shelves", async () => {
  const { writes } = setupApp((url, init) => {
    if (init.method === "PUT") return json({ error: "Nope." }, 500);
    return serve()(url, init);
  }, "#/explore");
  await openSeveranceFromExplore();

  fireEvent.click(
    await screen.findByRole("button", { name: "Not interested" }),
  );

  expect(await findSaid("alert")).toBeTruthy();
  expect(window.location.hash).toBe("#/title/series-2");
  expect(writes.some((w) => w.method === "PUT")).toBe(true);
  expect(screen.getByRole("button", { name: "Not interested" })).toBeTruthy();
});

test("a marked title that is added and then removed is on the shelves again", async () => {
  const hidden = new Set<string>();
  let inLibrary = false;
  const added = (): Title => ({
    ...full(severance),
    inLibrary: true,
    monitored: true,
    badge: { state: "searching", label: "Searching" },
  });
  const world = (url: URL, init: Request) => {
    if (url.pathname === "/api/titles/series-2/not-interested") {
      if (init.method === "PUT") hidden.add("series-2");
      return new Response(null, { status: 204 });
    }
    if (url.pathname === "/api/titles" && init.method === "POST") {
      inLibrary = true;
      hidden.delete("series-2");
      return json(added(), 201);
    }
    if (url.pathname === "/api/titles/series-2" && init.method === "DELETE") {
      inLibrary = false;
      return new Response(null, { status: 204 });
    }
    if (url.pathname === "/api/titles/series-2" && init.method === "GET")
      return inLibrary ? json(added()) : json({ error: "nope" }, 404);
    if (url.pathname === "/api/titles/series-2/about")
      return json(aboutOf({ notInterested: hidden.has("series-2") }));
    if (url.pathname === "/api/explore")
      return json(shelves(inLibrary ? new Set(["series-2"]) : hidden));
    if (url.pathname === "/api/wall")
      return json({ items: [{ source: "trending", title: severance }] });
    return json({ error: "nope" }, 404);
  };
  setupApp(world, "#/explore");
  await openSeveranceFromExplore();
  fireEvent.click(
    await screen.findByRole("button", { name: "Not interested" }),
  );
  await findSaid("status");

  window.location.hash = "#/title/series-2";
  fireEvent.click(await screen.findByRole("button", { name: "Add" }));
  await screen.findByRole("button", { name: "More actions" });
  fireEvent.click(
    within(askToRemove()).getByRole("button", {
      name: "Remove “Severance”",
    }),
  );
  await waitFor(() => expect(window.location.hash).not.toContain("title"));
  window.location.hash = "#/explore";

  const trending = within(await row("Trending this week"));
  await waitFor(() =>
    expect(
      trending.getByRole("button", { name: "Severance (2022)" }),
    ).toBeTruthy(),
  );
});
