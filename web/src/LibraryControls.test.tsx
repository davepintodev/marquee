// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Health, LibraryRescan, Title } from "./api/types";
import { aboutOf, dune, house, rels } from "./fixtures";
import {
  json,
  setupApp,
  titleApi,
  type Handler,
  findSaid,
  askToRemove,
} from "./testkit";

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-18T12:00:00Z") });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  window.location.hash = "";
});

const ok = (over: Partial<Health> = {}): Health => ({
  status: "ok",
  dryRun: false,
  checks: [
    { id: "tmdb", name: "TMDB", status: "ok", message: "Key accepted." },
  ],
  libraryTotals: {
    movies: { monitored: 1, onDisk: 1, total: 1 },
    episodes: { monitored: 5, onDisk: 5, total: 5 },
  },
  libraryProblems: [],
  ...over,
});

const scan = (over: Partial<LibraryRescan> = {}): LibraryRescan => ({
  titlesScanned: 22,
  adopted: 0,
  foundOnDisk: 0,
  missingOnDisk: 0,
  problems: 0,
  ...over,
});

const open = async (title: Title, extra?: Parameters<typeof titleApi>[1]) => {
  const world = setupApp(
    titleApi(title, extra, aboutOf()),
    `#/title/${title.id}`,
  );
  await screen.findByRole("heading", { name: title.title, level: 1 });
  return world;
};

const releasesAnswer: Handler = (url) =>
  (url.pathname.endsWith("/releases") ? json(rels) : undefined) as never;

test("a title removed with its files kept comes back on the wall when the rescan adopts it again", async () => {
  const summary = (inLibrary: boolean) => {
    const {
      id,
      tmdbId,
      kind,
      title,
      year,
      overview,
      posterPath,
      backdropPath,
    } = dune();
    return {
      id,
      tmdbId,
      kind,
      title,
      year,
      overview,
      posterPath,
      backdropPath,
      inLibrary,
      ...(inLibrary
        ? {
            monitored: true,
            badge: { state: "missing" as const, label: "Missing" },
          }
        : {}),
    };
  };
  let adopted = true;
  const { calls } = setupApp(async (url, init) => {
    if (url.pathname === "/api/wall")
      return json({
        items: [
          { source: adopted ? "library" : "trending", title: summary(adopted) },
        ],
      });
    if (url.pathname === "/api/titles/movie-1" && init.method === "DELETE") {
      adopted = false;
      return new Response(null, { status: 204 });
    }
    if (url.pathname === "/api/titles/movie-1") return json(dune());
    if (url.pathname === "/api/titles/movie-1/about")
      return json({ error: "nope" }, 404);
    if (url.pathname === "/api/health") return json(ok());
    if (url.pathname === "/api/library/rescan" && init.method === "POST") {
      adopted = true;
      return json(scan({ adopted: 1 }));
    }
    return json({ error: "nope" }, 404);
  }, "#/grid");

  fireEvent.click(
    (
      await screen.findAllByRole("button", {
        name: /^Dune \(2021\), Not monitored/,
      })
    )[0],
  );
  await screen.findByRole("heading", { name: "Dune", level: 1 });
  fireEvent.click(
    within(askToRemove()).getByRole("button", { name: "Remove “Dune”" }),
  );
  await waitFor(() => expect(window.location.hash).toBe("#/grid"));

  window.location.hash = "#/health";
  fireEvent.click(
    await screen.findByRole("button", { name: "Rescan library" }),
  );
  await screen.findByText("Rescanned 22 titles: 1 adopted.");
  await waitFor(() =>
    expect(calls.filter((u) => u.pathname === "/api/wall").length).toBe(2),
  );
  window.location.hash = "#/grid";

  expect(
    (
      await screen.findAllByRole("button", {
        name: /^Dune \(2021\), Not monitored/,
      })
    ).length,
  ).toBeGreaterThan(0);
});

const wrong = (title: Title, path: string) => (url: URL, init: Request) => {
  if (init.method === "POST" && url.pathname === path) {
    const t = title.kind === "movie" ? dune() : house();
    return json(t);
  }
  return releasesAnswer(url, init);
};

const openEpisode = async (
  title: Title,
  extra?: Parameters<typeof titleApi>[1],
) => {
  const world = await open(title, extra);
  fireEvent.click(
    screen.getByRole("button", { name: /^S04E01 Alone, on disk/ }),
  );
  return world;
};

test("Wrong file on an episode deletes that episode's file and says so", async () => {
  const { writes } = await openEpisode(
    house(),
    wrong(house(), "/api/titles/series-2/episodes/s04e01/wrong-file"),
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "This file is wrong" }),
  );
  const ask = screen.getByRole("group", { name: "Wrong file" });
  expect(
    within(ask).getByText(/Delete S04E01 Alone and its subtitles/),
  ).toBeTruthy();
  fireEvent.click(
    within(ask).getByRole("button", { name: "Delete, search again" }),
  );

  expect((await findSaid("status")).textContent).toBe(
    "Deleted the file for S04E01 Alone. Searching again.",
  );
  expect(writes).toEqual([
    {
      method: "POST",
      path: "/api/titles/series-2/episodes/s04e01/wrong-file",
      body: { reSearch: true },
    },
  ]);
});

test("'Delete, choose myself' on an episode keeps its releases open for choosing", async () => {
  const { writes, calls } = await openEpisode(
    house(),
    wrong(house(), "/api/titles/series-2/episodes/s04e01/wrong-file"),
  );
  await screen.findByRole("table", { name: /Releases for/ });
  fireEvent.click(screen.getByRole("button", { name: "This file is wrong" }));
  fireEvent.click(
    within(screen.getByRole("group", { name: "Wrong file" })).getByRole(
      "button",
      { name: "Delete, choose myself" },
    ),
  );

  await waitFor(() =>
    expect(writes).toEqual([
      {
        method: "POST",
        path: "/api/titles/series-2/episodes/s04e01/wrong-file",
        body: { reSearch: false },
      },
    ]),
  );
  await waitFor(() =>
    expect(calls.filter((u) => u.pathname.endsWith("/releases")).length).toBe(
      2,
    ),
  );
  expect(
    await screen.findByRole("table", { name: /Releases for/ }),
  ).toBeTruthy();
});
