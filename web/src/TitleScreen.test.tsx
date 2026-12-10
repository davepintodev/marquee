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
import type { Title, TitleAbout } from "./api/types";
import { aboutOf, dune, house, profiles, queued } from "./fixtures";
import { createApi } from "./api/client";
import { BASE, FakeEventSource, json, setupApp, titleApi } from "./testkit";
import { TitleScreen } from "./TitleScreen";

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

const open = async (
  title: Title,
  extra?: Parameters<typeof titleApi>[1],
  about: TitleAbout | null = aboutOf(),
) => {
  const world = setupApp(titleApi(title, extra, about), `#/title/${title.id}`);
  await screen.findByRole("heading", { name: title.title, level: 1 });
  return world;
};

const flow = () => screen.getByRole("region", { name: /^Progress of / });

test("only an episode that is moving carries the steps, under its own row", async () => {
  await open(house());
  expect(
    screen
      .getAllByRole("region", { name: /^Progress of / })
      .map((r) => r.getAttribute("aria-label")),
  ).toEqual([
    "Progress of S04E03 You Don't Want to Know",
    "Progress of S04E04 Sex Kills",
  ]);
  const first = screen.getByRole("region", {
    name: "Progress of S04E03 You Don't Want to Know",
  });
  expect(
    within(first)
      .getAllByRole("listitem")
      .find((li) =>
        li.querySelector(".wkf-label")!.textContent!.startsWith("Download"),
      )!
      .getAttribute("data-status"),
  ).toBe("live");
});

test("download progress moves the episode without a reload", async () => {
  const { calls } = await open(house());
  await waitFor(() => expect(FakeEventSource.open().length).toBe(1));
  const before = calls.length;

  FakeEventSource.open()[0].emit("progress", {
    downloadId: "d",
    titleId: "series-2",
    episode: "s04e03",
    state: "downloading",
    percent: 61,
    bytesDone: 61,
    bytesTotal: 100,
  });

  expect(
    await screen.findByRole("button", { name: /, Downloading 61%/ }),
  ).toBeTruthy();
  expect(calls.length).toBe(before);
});

test("TorBox caching progress shows on the episode as Caching, not Downloading", async () => {
  await open(house());
  await waitFor(() => expect(FakeEventSource.open().length).toBe(1));

  FakeEventSource.open()[0].emit("progress", {
    downloadId: "d",
    titleId: "series-2",
    episode: "s04e03",
    state: "caching",
    percent: 42,
    bytesDone: 0,
    bytesTotal: 0,
  });

  expect(
    await screen.findByRole("button", { name: /, Fetching on TorBox 42%/ }),
  ).toBeTruthy();
  expect(screen.queryByText(/Downloading 42%/)).toBeNull();
});

test("an open episode survives the title being refreshed from under it", async () => {
  const { calls } = await open(house(), (url) =>
    url.pathname === "/api/titles/series-2/releases"
      ? json({ candidates: [], dropped: [] })
      : undefined,
  );
  fireEvent.click(screen.getByRole("button", { name: /S04E02 Big Baby/ }));
  await waitFor(() => expect(FakeEventSource.open().length).toBe(1));
  const loads = () =>
    calls.filter((u) => u.pathname === "/api/titles/series-2").length;
  const before = loads();

  FakeEventSource.open()[0].emit("title", { titleId: "series-2" });
  await waitFor(() => expect(loads()).toBe(before + 1));

  expect(
    screen
      .getByRole("button", { name: /S04E02 Big Baby/ })
      .getAttribute("aria-expanded"),
  ).toBe("true");
});

test("Esc pressed while an episode row is folding does not leave the page, and neither does Esc with focus on the page body", async () => {
  await open(house(), (url) =>
    url.pathname === "/api/titles/series-2/releases"
      ? json({ candidates: [], dropped: [] })
      : undefined,
  );
  const row = screen.getByRole("button", { name: /S04E02 Big Baby/ });
  fireEvent.click(row);
  await screen.findByText(/No releases for/);

  (document.activeElement as HTMLElement | null)?.blur();
  fireEvent.keyDown(document.body, { key: "Escape" });
  fireEvent.keyDown(document.body, { key: "Escape" });
  expect(window.location.hash).toBe("#/title/series-2");
  await new Promise<void>((resolve) => {
    const mo = new MutationObserver(() => {
      if (row.getAttribute("aria-expanded") !== "false") return;
      mo.disconnect();
      fireEvent.keyDown(document.body, { key: "Escape" });
      resolve();
    });
    mo.observe(row, { attributes: true });
  });
  await waitFor(() => expect(window.location.hash).toBe("#/grid"));
});

test("the screen's own fade is decided once, when it mounts: a morph in progress suppresses it for good", async () => {
  document.documentElement.setAttribute("data-morph", "");
  try {
    await open(house());
    expect(screen.getByRole("main").hasAttribute("data-enter")).toBe(false);
    document.documentElement.removeAttribute("data-morph");
    fireEvent.click(screen.getByRole("button", { name: "History" }));
    expect(screen.getByRole("main").hasAttribute("data-enter")).toBe(false);
  } finally {
    document.documentElement.removeAttribute("data-morph");
  }
  cleanup();
  window.location.hash = "";
  await open(house());
  expect(screen.getByRole("main").hasAttribute("data-enter")).toBe(true);
});

test("the facts line of the title still loading shows no year 0 either", () => {
  const seed = {
    id: "movie-9",
    tmdbId: 9,
    kind: "movie" as const,
    title: "Marley",
    year: 0,
    overview: "",
    posterPath: "",
    backdropPath: "",
    inLibrary: false,
  };
  const api = createApi({
    baseUrl: BASE,
    fetch: (() => new Promise(() => {})) as unknown as typeof fetch,
  });
  render(
    <TitleScreen
      api={api}
      id={seed.id}
      seed={seed}
      onClose={() => {}}
      onChanged={() => {}}
      onRemoved={() => {}}
      onToast={() => {}}
      onHidden={() => {}}
    />,
  );
  expect(document.querySelector(".ts-facts")!.textContent).toBe("Movie");
});

const downloading = () =>
  dune({
    badge: { state: "downloading", label: "Downloading 40%", percent: 40 },
  });
const transfers =
  (state: () => "downloading" | "paused"): Parameters<typeof titleApi>[1] =>
  (url, init) => {
    const download = queued({ state: state(), percent: 40 });
    if (url.pathname === "/api/downloads")
      return json({ paused: false, downloads: [download] });
    if (init.method !== "POST") return undefined;
    if (url.pathname.endsWith("/downloads/cancel"))
      return new Response(null, { status: 204 });
    if (url.pathname.includes("/downloads/"))
      return json({ downloads: [download] });
    return undefined;
  };

test("a Resume the server leaves paused (Pause all is on) keeps Resume and the strip's Paused in step", async () => {
  await open(
    downloading(),
    transfers(() => "paused"),
  );

  fireEvent.click(await screen.findByRole("button", { name: "Resume" }));

  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Resume" }).getAttribute("aria-busy"),
    ).toBe("false"),
  );
  expect(screen.queryByRole("button", { name: "Pause" })).toBeNull();
  expect(
    screen.getByRole("button", { name: /^Dune, Paused at 40%/ }),
  ).toBeTruthy();
});

test("a download paused elsewhere turns Pause into Resume when the title's live event arrives", async () => {
  let state: "downloading" | "paused" = "downloading";
  await open(
    downloading(),
    transfers(() => state),
  );
  await screen.findByRole("button", { name: "Pause" });

  state = "paused";
  FakeEventSource.open()[0].emit("title", { titleId: "movie-1" });

  await screen.findByRole("button", { name: "Resume" });
  expect(
    screen.getByRole("button", { name: /^Dune, Paused at 40%/ }),
  ).toBeTruthy();
});

test("a paused title whose queue can no longer be read falls back to Pause, not a stale Resume", async () => {
  let fail = false;
  const answer = transfers(() => "paused")!;
  await open(downloading(), (url, init) =>
    fail && url.pathname === "/api/downloads"
      ? json({ error: "down" }, 500)
      : answer(url, init),
  );
  await screen.findByRole("button", { name: "Resume" });

  fail = true;
  FakeEventSource.open()[0].emit("title", { titleId: "movie-1" });

  await screen.findByRole("button", { name: "Pause" });
});

test("a title opened while its download is paused leads with Resume and reads Paused", async () => {
  await open(
    downloading(),
    transfers(() => "paused"),
  );

  await screen.findByRole("button", { name: "Resume" });
  expect(
    screen.getByRole("button", { name: /^Dune, Paused at 40%/ }),
  ).toBeTruthy();
  expect(
    within(flow()).getByText("Paused", { selector: "[aria-live]" }),
  ).toBeTruthy();
  expect(within(flow()).queryByText(/Downloading/)).toBeNull();
});
