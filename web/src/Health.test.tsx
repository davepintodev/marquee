// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { type Handler, json, setupApp } from "./testkit";

const check = (
  id: string,
  name: string,
  status: "ok" | "warning" | "error" = "ok",
  message = "Fine.",
) => ({ id, name, status, message });

const base = (over: Record<string, unknown> = {}) => ({
  status: "ok",
  dryRun: false,
  checks: [check("tmdb", "TMDB"), check("aiostreams", "AIOStreams")],
  libraryProblems: [],
  libraryTotals: {
    movies: { monitored: 0, onDisk: 0, total: 0 },
    episodes: { monitored: 0, onDisk: 0, total: 0 },
  },
  ...over,
});

const scan = (over: Record<string, number> = {}) => ({
  titlesScanned: 22,
  adopted: 0,
  foundOnDisk: 0,
  missingOnDisk: 0,
  problems: 0,
  ...over,
});

function serve(data: Record<string, unknown>, extra?: Handler): Handler {
  return (url, init) => {
    const special = extra?.(url, init);
    if (special) return special;
    if (url.pathname === "/api/wall") return json({ items: [] });
    if (url.pathname === "/api/health") return json(data);
    return json({ error: "nope" }, 404);
  };
}

async function board() {
  const main = await screen.findByRole("main", { name: "Health" });
  await waitFor(() =>
    expect(main.querySelector(".bd-verdict h2")).not.toBeNull(),
  );
  return main;
}

async function show(data: Record<string, unknown>, extra?: Handler) {
  cleanup();
  window.location.hash = "";
  setupApp(serve(data, extra), "#/health");
  return board();
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.location.hash = "";
});

test("Health's headline: dry-run alone is not downloading yet, a clean bill is ready", async () => {
  let main = await show(
    base({
      status: "warning",
      dryRun: true,
      checks: [
        check(
          "dry_run",
          "Dry run",
          "warning",
          "Dry run is on, so nothing downloads. Turn it off in Settings → Downloads.",
        ),
        check("tmdb", "TMDB"),
      ],
    }),
  );
  const head = within(main).getByRole("heading", {
    level: 2,
    name: /not downloading yet/i,
  });
  expect(head.parentElement?.textContent).toContain("nothing downloads");
  expect(within(main).getByText("1 warning · 1 passing")).toBeTruthy();

  main = await show(
    base({
      status: "ok",
      dryRun: false,
      checks: [check("tmdb", "TMDB"), check("aiostreams", "AIOStreams")],
    }),
  );
  const ready = within(main).getByRole("heading", {
    level: 2,
    name: /ready to download/i,
  });
  expect(ready.parentElement?.textContent).toContain("Every check passed.");
  expect(within(main).getByText("2 passing")).toBeTruthy();
});

test("Rescan library says what it found in one toast and checks health again", async () => {
  let checks = 0;
  let reset = false;
  const handler = serve(base(), (url, init) => {
    if (url.pathname === "/api/health" && reset) checks++;
    if (url.pathname === "/api/library/rescan" && init.method === "POST")
      return json(scan());
    return undefined;
  });
  setupApp(handler, "#/health");
  const main = await board();
  reset = true;
  fireEvent.click(within(main).getByRole("button", { name: "Rescan library" }));
  await waitFor(() => {
    const toast = document.querySelector(".toast");
    expect(toast?.textContent).toMatch(/^Rescanned \d+ titles/);
  });
  expect(document.querySelectorAll(".toast")).toHaveLength(1);
  await waitFor(() => expect(checks).toBe(1));
});

test("a Jellyfin-only problem, a subfit that is down or a plain warning never blocks the headline", async () => {
  let main = await show(
    base({
      status: "error",
      checks: [
        check("jellyfin", "Jellyfin", "error", "Jellyfin is not answering."),
      ],
    }),
  );
  let head = within(main).getByRole("heading", {
    level: 2,
    name: /ready to download/i,
  });
  expect(head.parentElement?.getAttribute("data-blocked")).toBe("false");

  main = await show(
    base({
      status: "error",
      checks: [check("subfit", "subfit", "error")],
    }),
  );
  head = within(main).getByRole("heading", {
    level: 2,
    name: /ready to download/i,
  });
  expect(head.parentElement?.getAttribute("data-blocked")).toBe("false");

  main = await show(
    base({
      status: "warning",
      checks: [check("fake_data", "Data", "warning", "Some fixture data.")],
    }),
  );
  expect(
    within(main).getByRole("heading", {
      level: 2,
      name: /ready, with a note/i,
    }),
  ).toBeTruthy();
});

test("the path runs TMDB, AIOStreams, TorBox, Jellyfin, subfit, with a check this build does not know last", async () => {
  const main = await show(
    base({
      status: "warning",
      checks: [
        check("later", "Later"),
        check("subfit", "subfit", "warning"),
        check("jellyfin", "Jellyfin"),
        check("torbox", "TorBox"),
        check("tmdb", "TMDB"),
        check("aiostreams", "AIOStreams"),
      ],
    }),
  );
  const list = within(main).getByRole("list", {
    name: /in the order a title travels/i,
  });
  const stops = [...list.querySelectorAll("li")];
  expect(
    stops.map((s) => s.querySelector(".bd-name")?.firstChild?.textContent),
  ).toEqual(["TMDB", "AIOStreams", "TorBox", "Jellyfin", "subfit", "Later"]);
  expect(stops[4].getAttribute("data-status")).toBe("warning");
});

test("dry-run is a gate across the path: a failed check breaks the link into it, and past the gate the links are paused", async () => {
  let main = await show(
    base({
      status: "error",
      dryRun: true,
      checks: [
        check("dry_run", "Dry-run", "warning"),
        check("aiostreams", "AIOStreams", "error"),
        check("tmdb", "TMDB"),
        check("temp_path", "Temp path", "error"),
      ],
    }),
  );
  const stops = () => [
    ...within(main)
      .getByRole("list", { name: /in the order a title travels/i })
      .querySelectorAll("li"),
  ];
  expect(stops().map((s) => s.getAttribute("data-gate"))).toEqual([
    "false",
    "false",
    "true",
    "false",
  ]);
  expect(stops().map((s) => s.getAttribute("data-out"))).toEqual([
    "broken",
    "flow",
    "broken",
    "end",
  ]);

  main = await show(
    base({
      status: "warning",
      dryRun: true,
      checks: [
        check("dry_run", "Dry-run", "warning"),
        check("tmdb", "TMDB"),
        check("temp_path", "Temp path"),
      ],
    }),
  );
  expect(stops().map((s) => s.getAttribute("data-out"))).toEqual([
    "flow",
    "paused",
    "end",
  ]);
});

test("the library reads its counts and problems in words, singular or plural, and an empty one has nothing to unfold", async () => {
  const problem = {
    path: "Movies/Heat",
    reason: "ambiguous" as const,
    message: "Matched more than one TMDB title; add the title to pick one.",
  };
  let main = await show(
    base({
      libraryTotals: {
        movies: { monitored: 1, onDisk: 1, total: 1 },
        episodes: { monitored: 1, onDisk: 1, total: 1 },
      },
      libraryProblems: [problem],
    }),
  );
  let lib = within(main).getByRole("region", { name: /library/i });
  expect(
    within(lib).getByText("1 of 1 movie · 1 of 1 episode on disk"),
  ).toBeTruthy();
  expect(within(lib).getByText("1 problem", { exact: true })).toBeTruthy();

  main = await show(
    base({
      libraryTotals: {
        movies: { monitored: 4, onDisk: 4, total: 4 },
        episodes: { monitored: 10, onDisk: 8, total: 13 },
      },
    }),
  );
  lib = within(main).getByRole("region", { name: /library/i });
  expect(
    within(lib).getByText("4 of 4 movies · 8 of 13 episodes on disk"),
  ).toBeTruthy();

  main = await show(base());
  lib = within(main).getByRole("region", { name: /library/i });
  expect(within(lib).getByText("No problems")).toBeTruthy();
  expect(
    within(lib).getByText("0 of 0 movies · 0 of 0 episodes on disk"),
  ).toBeTruthy();
  expect(
    within(lib)
      .getAllByRole("button")
      .map((b) => b.textContent),
  ).toEqual(["Rescan library"]);
});

test("a library rescan that adopted titles reads the wall again", async () => {
  let walls = 0;
  const handler = serve(base(), (url, init) => {
    if (url.pathname === "/api/wall") walls++;
    if (url.pathname === "/api/library/rescan" && init.method === "POST")
      return json(scan({ adopted: 1 }));
    return undefined;
  });
  setupApp(handler, "#/health");
  const main = await board();
  await waitFor(() => expect(walls).toBe(1));
  fireEvent.click(within(main).getByRole("button", { name: "Rescan library" }));
  await waitFor(() =>
    expect(document.querySelector(".toast")?.textContent).toBe(
      "Rescanned 22 titles: 1 adopted.",
    ),
  );
  await waitFor(() => expect(walls).toBe(2));
});

test("a rescan that changed nothing says so, and a double click scans once", async () => {
  let scans = 0;
  const handler = serve(base(), (url, init) => {
    if (url.pathname === "/api/library/rescan" && init.method === "POST") {
      scans++;
      return json(scan({ titlesScanned: 1 }));
    }
    return undefined;
  });
  setupApp(handler, "#/health");
  const main = await board();
  const button = within(main).getByRole("button", { name: "Rescan library" });
  fireEvent.click(button);
  fireEvent.click(button);
  await waitFor(() =>
    expect(document.querySelector(".toast")?.textContent).toBe(
      "Rescanned 1 title. Nothing changed.",
    ),
  );
  expect(scans).toBe(1);
});
