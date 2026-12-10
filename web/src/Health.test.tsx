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
import { Health } from "./Health";
import { createApi } from "./api/client";
import type { Health as HealthData } from "./api/types";
import { findSaid, querySaid } from "./testkit";

const BASE = "http://marquee.test";

const sick: HealthData = {
  status: "error",
  dryRun: true,
  checks: [
    {
      id: "dry_run",
      name: "Dry-run",
      status: "warning",
      message:
        "Dry-run is on: marquee searches and chooses but never downloads.",
    },
    {
      id: "aiostreams",
      name: "AIOStreams",
      status: "error",
      message:
        "AIOStreams is not answering; check that it is running and that the manifest URL is right.",
    },
    { id: "tmdb", name: "TMDB", status: "ok", message: "Key accepted." },
    {
      id: "temp_path",
      name: "Temp path",
      status: "error",
      message:
        "The temp folder is on a different filesystem than the movies folder.",
    },
  ],
  libraryTotals: {
    movies: { monitored: 7, onDisk: 6, total: 7 },
    episodes: { monitored: 15, onDisk: 12, total: 15 },
  },
  libraryProblems: [
    {
      path: "Movies/Heat",
      reason: "ambiguous",
      message:
        "Matched more than one TMDB title (1995 and 1986); add the title to pick one.",
    },
    {
      path: "Series/Unknown Show",
      reason: "unmatched",
      message: "No TMDB title matches this folder name.",
    },
    {
      path: "Series/House/Season 4/notes.txt",
      reason: "unparsed_file",
      message: "The file name has no S01E01 token; ignored.",
    },
  ],
};

const fine = (over: Partial<HealthData> = {}): HealthData => ({
  status: "ok",
  dryRun: false,
  checks: [
    {
      id: "aiostreams",
      name: "AIOStreams",
      status: "ok",
      message: "Reachable.",
    },
    { id: "tmdb", name: "TMDB", status: "ok", message: "Key accepted." },
  ],
  libraryTotals: {
    movies: { monitored: 1, onDisk: 1, total: 1 },
    episodes: { monitored: 1, onDisk: 1, total: 1 },
  },
  libraryProblems: [],
  ...over,
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function setup(
  answers: (() => Response)[],
  props: { onClose?: () => void; onForget?: () => void } = {},
) {
  let n = 0;
  const fetchStub = vi.fn(async () =>
    answers[Math.min(n++, answers.length - 1)](),
  );
  const api = createApi({
    baseUrl: BASE,
    fetch: fetchStub as unknown as typeof fetch,
  });
  render(
    <Health
      api={api}
      onClose={props.onClose ?? (() => {})}
      onForget={props.onForget}
      onToast={() => {}}
      onRescanned={() => {}}
    />,
  );
  return fetchStub;
}

beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => {}));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const line = async () =>
  within(
    await screen.findByRole("list", { name: /in the order a title travels/i }),
  ).getAllByRole("listitem");

test("the headline follows the checks: a dry-run alone is not downloading yet, a clean bill is ready", async () => {
  setup([
    () =>
      json(
        fine({
          status: "warning",
          dryRun: true,
          checks: [sick.checks[0], sick.checks[2]],
        }),
      ),
  ]);
  const head = await screen.findByRole("heading", {
    level: 2,
    name: /not downloading yet/i,
  });
  expect(head.parentElement?.textContent).toContain("never downloads");
  expect(screen.getByText("1 warning · 1 passing")).toBeTruthy();
  cleanup();

  setup([() => json(fine())]);
  const ready = await screen.findByRole("heading", {
    level: 2,
    name: /ready to download/i,
  });
  expect(ready.parentElement?.textContent).toContain("Every check passed.");
  expect(screen.getByText("2 passing")).toBeTruthy();
});

test("a Jellyfin-only problem or a plain warning does not block the headline", async () => {
  const jelly = {
    id: "jellyfin" as const,
    name: "Jellyfin",
    status: "error" as const,
    message: "Jellyfin is not answering.",
  };
  setup([() => json(fine({ status: "error", checks: [jelly] }))]);
  const ready = await screen.findByRole("heading", {
    level: 2,
    name: /ready to download/i,
  });
  expect(ready.parentElement?.getAttribute("data-blocked")).toBe("false");
  cleanup();

  const note = {
    id: "fake_data" as const,
    name: "Data",
    status: "warning" as const,
    message: "Some fixture data.",
  };
  setup([() => json(fine({ status: "warning", checks: [note] }))]);
  await screen.findByRole("heading", { level: 2, name: /ready, with a note/i });
});

test("subfit is the last stop on the path, and a subfit that is down is a note, never a blocker", async () => {
  const subfit = {
    id: "subfit" as const,
    name: "subfit",
    status: "warning" as const,
    message: "subfit is not reachable. Imports still succeed; subtitles wait.",
  };
  const jelly = {
    id: "jellyfin" as const,
    name: "Jellyfin",
    status: "ok" as const,
    message: "Reachable.",
  };
  setup([
    () =>
      json(
        fine({
          status: "warning",
          checks: [
            subfit,
            jelly,
            {
              id: "tmdb",
              name: "TMDB",
              status: "ok",
              message: "Key accepted.",
            },
          ],
        }),
      ),
  ]);

  const stops = await line();
  expect(
    stops.map((s) => s.querySelector(".bd-name")?.firstChild?.textContent),
  ).toEqual(["TMDB", "Jellyfin", "subfit"]);
  expect(stops.map((s) => s.getAttribute("data-status"))).toEqual([
    "ok",
    "ok",
    "warning",
  ]);
  await screen.findByRole("heading", { level: 2, name: /ready, with a note/i });
  cleanup();

  setup([
    () =>
      json(
        fine({
          status: "error",
          checks: [{ ...subfit, status: "error" as const }],
        }),
      ),
  ]);
  const ready = await screen.findByRole("heading", {
    level: 2,
    name: /ready to download/i,
  });
  expect(ready.parentElement?.getAttribute("data-blocked")).toBe("false");
});

test("the fold controls point at their region only while it is on screen, and never at a hidden detail list on narrow screens", async () => {
  const original = window.innerWidth;
  try {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 1280,
    });
    setup([() => json(sick)]);
    await line();
    const details = screen.getByRole("button", { name: /show details/i });
    expect(details.getAttribute("aria-controls")).toBeNull();
    expect(details.querySelector(".fold-chev")).toBeTruthy();
    fireEvent.click(details);
    const wideId = screen
      .getByRole("button", { name: /hide details/i })
      .getAttribute("aria-controls");
    expect(
      wideId &&
        document.getElementById(wideId)?.classList.contains("bd-detail"),
    ).toBe(true);
    cleanup();

    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 390,
    });
    setup([() => json(sick)]);
    await line();
    fireEvent.click(screen.getByRole("button", { name: /show details/i }));
    const narrowId = screen
      .getByRole("button", { name: /hide details/i })
      .getAttribute("aria-controls");
    const target = narrowId ? document.getElementById(narrowId) : null;
    expect(target?.classList.contains("bd-detail")).not.toBe(true);
    expect(target?.classList.contains("bd-line")).toBe(true);
  } finally {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: original,
    });
  }
});

test("a dry-run that is on is a gate across the path; a failed check breaks the link that leads to it", async () => {
  setup([() => json(sick)]);

  const stops = await line();
  expect(stops.map((s) => s.getAttribute("data-gate"))).toEqual([
    "false",
    "false",
    "true",
    "false",
  ]);
  // TMDB leads into the failed AIOStreams; AIOStreams leads into the gate; the gate leads into the failed temp path.
  expect(stops.map((s) => s.getAttribute("data-out"))).toEqual([
    "broken",
    "flow",
    "broken",
    "end",
  ]);
});

test("past the gate the links are paused, not flowing", async () => {
  const checks = [
    {
      id: "dry_run" as const,
      name: "Dry-run",
      status: "warning" as const,
      message: "on",
    },
    { id: "tmdb" as const, name: "TMDB", status: "ok" as const, message: "ok" },
    {
      id: "temp_path" as const,
      name: "Temp path",
      status: "ok" as const,
      message: "ok",
    },
  ];
  setup([() => json(fine({ checks }))]);

  expect((await line()).map((s) => s.getAttribute("data-out"))).toEqual([
    "flow",
    "paused",
    "end",
  ]);
});

test("a check this build does not know goes after the known ones", async () => {
  setup([
    () =>
      json(
        fine({
          checks: [
            {
              id: "later" as "tmdb",
              name: "Later",
              status: "ok",
              message: "m",
            },
            sick.checks[2],
          ],
        }),
      ),
  ]);
  expect(
    (await line()).map(
      (s) => s.querySelector(".bd-name")?.firstChild?.textContent,
    ),
  ).toEqual(["TMDB", "Later"]);
});

test("a library with one problem and one title of each kind reads in the singular", async () => {
  setup([
    () =>
      json(
        fine({
          libraryTotals: {
            movies: { monitored: 1, onDisk: 1, total: 1 },
            episodes: { monitored: 1, onDisk: 1, total: 1 },
          },
          libraryProblems: [sick.libraryProblems[0]],
        }),
      ),
  ]);
  const lib = await screen.findByRole("region", { name: /library/i });
  expect(
    within(lib).getByText("1 of 1 movie · 1 of 1 episode on disk"),
  ).toBeTruthy();
  expect(within(lib).getByText("1 problem")).toBeTruthy();
});

test("the library counts what is on disk out of everything monitored or on disk", async () => {
  setup([
    () =>
      json(
        fine({
          libraryTotals: {
            movies: { monitored: 4, onDisk: 4, total: 4 },
            episodes: { monitored: 10, onDisk: 8, total: 13 },
          },
        }),
      ),
  ]);
  const lib = await screen.findByRole("region", { name: /library/i });
  expect(
    within(lib).getByText("4 of 4 movies · 8 of 13 episodes on disk"),
  ).toBeTruthy();
});

test("a library with no problems says so and has nothing to unfold; an empty one counts zero", async () => {
  setup([
    () =>
      json(
        fine({
          libraryTotals: {
            movies: { monitored: 0, onDisk: 0, total: 0 },
            episodes: { monitored: 0, onDisk: 0, total: 0 },
          },
        }),
      ),
  ]);

  const lib = await screen.findByRole("region", { name: /library/i });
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

test("a failed read says why and Try again reads once more", async () => {
  const fetchStub = setup([
    () => json({ error: "something went wrong inside marquee" }, 500),
    () => json(sick),
  ]);

  expect(await findSaid("alert")).toHaveProperty(
    "textContent",
    expect.stringContaining("something went wrong"),
  );
  expect(screen.queryByRole("button", { name: /check again/i })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /try again/i }));
  await line();
  expect(querySaid("alert")).toBeNull();
  expect(fetchStub).toHaveBeenCalledTimes(2);
});

test("a failed Check again says why instead of leaving a stale answer", async () => {
  setup([
    () => json(sick),
    () => json({ error: "something went wrong inside marquee" }, 500),
  ]);
  await line();
  fireEvent.click(screen.getByRole("button", { name: /check again/i }));
  expect(await findSaid("alert")).toBeTruthy();
});

test("Forget on this device asks first with Keep it before Forget, opens on Keep it, and only Forget forgets", async () => {
  const onForget = vi.fn();
  setup([() => json(sick)], { onForget });
  const sec = await screen.findByRole("region", { name: /api token/i });

  fireEvent.click(
    within(sec).getByRole("button", { name: /forget on this device/i }),
  );
  const ask = within(sec).getByRole("group", {
    name: /forget the saved API token/i,
  });
  expect(onForget).not.toHaveBeenCalled();
  const buttons = within(ask).getAllByRole("button");
  expect(buttons.map((b) => b.textContent)).toEqual(["Keep it", "Forget"]);
  expect(document.activeElement).toBe(buttons[0]);

  fireEvent.click(buttons[0]);
  expect(onForget).not.toHaveBeenCalled();
  const again = within(sec).getByRole("button", {
    name: /forget on this device/i,
  });
  await waitFor(() => expect(document.activeElement).toBe(again));

  fireEvent.click(again);
  fireEvent.click(within(sec).getByRole("button", { name: "Forget" }));
  expect(onForget).toHaveBeenCalledTimes(1);
});

test("TorBox is a stop on the path right after AIOStreams", async () => {
  setup([
    () =>
      json(
        fine({
          checks: [
            {
              id: "jellyfin",
              name: "Jellyfin",
              status: "ok",
              message: "Reachable.",
            },
            {
              id: "torbox",
              name: "TorBox",
              status: "ok",
              message: "Key accepted.",
            },
            {
              id: "tmdb",
              name: "TMDB",
              status: "ok",
              message: "Key accepted.",
            },
            {
              id: "aiostreams",
              name: "AIOStreams",
              status: "ok",
              message: "Reachable.",
            },
          ],
        }),
      ),
  ]);

  const stops = await line();
  expect(
    stops.map((s) => s.querySelector(".bd-name")?.firstChild?.textContent),
  ).toEqual(["TMDB", "AIOStreams", "TorBox", "Jellyfin"]);
});
