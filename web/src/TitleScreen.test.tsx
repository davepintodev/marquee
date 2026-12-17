// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Title, TitleAbout } from "./api/types";
import { aboutOf, dune, house, queued, rels } from "./fixtures";
import { FakeEventSource, json, setupApp, titleApi } from "./testkit";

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

const GB = 1024 ** 3;

function again() {
  cleanup();
  window.location.hash = "";
}

const actions = (main: HTMLElement) =>
  [...main.querySelectorAll(".ts-actions button")]
    .filter((b) => !b.closest(".ts-fold-panel"))
    .map((b) => b.getAttribute("aria-label") ?? b.textContent)
    .filter((name) => name !== "Trailer");

const patchEpisodes = (
  t: Title,
  over: Record<string, Record<string, unknown>>,
): Title => ({
  ...t,
  seasons: t.seasons.map((s) =>
    s.number === 4
      ? {
          ...s,
          episodes: s.episodes.map((e) =>
            over[e.id] ? ({ ...e, ...over[e.id] } as typeof e) : e,
          ),
        }
      : s,
  ),
});

const episodeDl = (episode: string, over: Record<string, unknown> = {}) => ({
  id: `dl-${episode}`,
  titleId: "series-2",
  titleName: "House",
  episode,
  releaseName: `House.${episode.toUpperCase()}-GRP`,
  state: "downloading",
  percent: 40,
  bytesDone: 4 * GB,
  bytesTotal: 10 * GB,
  stalled: false,
  bytesPerSecond: 1024 ** 2,
  ...over,
});

test("with TMDB's score alone there is one mark, and with none no Scores list", async () => {
  await open(
    house(),
    undefined,
    aboutOf({
      ratings: [{ source: "tmdb", score: 8.2, scale: 10, votes: 10 }],
    }),
  );
  expect(
    within(await screen.findByRole("list", { name: "Scores" })).getAllByRole(
      "listitem",
    ),
  ).toHaveLength(1);
  again();
  await open(house(), undefined, aboutOf({ ratings: [] }));
  expect(await screen.findByRole("heading", { name: "Cast" })).toBeTruthy();
  expect(screen.queryByRole("list", { name: "Scores" })).toBeNull();
});

test("a similar title with no year shows no 0", async () => {
  await open(
    house(),
    undefined,
    aboutOf({
      similar: [
        {
          id: "series-9",
          tmdbId: 9,
          kind: "series",
          title: "Marley",
          year: 0,
          overview: "",
          posterPath: "",
          backdropPath: "",
          inLibrary: false,
        },
      ],
    }),
  );
  const marley = await screen.findByRole("button", { name: "Marley" });
  expect(marley.textContent).not.toContain("0");
});

test("the season tabs name what they show and own the episode list; a season with nothing missing says so", async () => {
  await open(house());
  const main = screen.getByRole("main");
  const selected = main.querySelector<HTMLElement>(
    '[role="tab"][aria-selected="true"]',
  )!;
  const label = selected.getAttribute("aria-label")!;
  expect(label.startsWith(selected.textContent!)).toBe(true);
  expect(label).toMatch(/, season \d+, \d+ of \d+ downloaded$/);
  const panel = main.querySelector<HTMLElement>('[role="tabpanel"]')!;
  expect(selected.getAttribute("aria-controls")).toBe(panel.id);
  expect(panel.getAttribute("aria-labelledby")).toBe(selected.id);

  const full = [...main.querySelectorAll<HTMLElement>('[role="tab"]')].find(
    (t) => /, (\d+) of \1 downloaded$/.test(t.getAttribute("aria-label") ?? ""),
  )!;
  expect(full).toBeDefined();
  fireEvent.click(full);
  fireEvent.click(
    within(main).getByRole("button", {
      name: "Only episodes not downloaded",
    }),
  );
  expect(await screen.findByText("Every episode is downloaded.")).toBeTruthy();
});

test("a failure in History is a bold reason with a dot and no pill, and only a retryable one has a quiet Retry", async () => {
  const title = house({
    history: [
      {
        id: "h-stuck",
        at: "2026-11-18T09:42:00Z",
        kind: "failed",
        titleId: "series-2",
        titleName: "House",
        episode: "s04e02",
        message: "Stuck. No data for 1 minute; trying the next release.",
        reason: "stalled",
        retryable: true,
      },
      {
        id: "h-exe",
        at: "2026-11-18T08:15:00Z",
        kind: "failed",
        titleId: "series-2",
        titleName: "House",
        episode: "s04e03",
        message: "Not a video. The release was a .exe file.",
        reason: "not_video",
        retryable: false,
      },
      {
        id: "h-ok",
        at: "2026-11-17T21:05:00Z",
        kind: "imported",
        titleId: "series-2",
        titleName: "House",
        episode: "s04e01",
        message: "Imported House - S04E01.",
        retryable: false,
      },
    ],
  });
  await open(title);
  const main = screen.getByRole("main");
  fireEvent.click(within(main).getByRole("button", { name: "History" }));
  const list = await screen.findByRole("list", { name: "History" });
  const failed = within(list)
    .getAllByRole("listitem")
    .filter((r) => r.getAttribute("data-failed") === "true");
  expect(failed.length).toBe(2);
  expect(failed[0].querySelector("b")).not.toBeNull();
  for (const row of failed)
    expect(row.querySelectorAll(".badge, .reason, .pill")).toHaveLength(0);
  const retries = within(list).getAllByRole("button", { name: /^Retry / });
  expect(retries.length).toBeLessThan(failed.length);
  expect(retries[0].className).toMatch(/link-btn/);
  expect(retries[0].querySelector("svg")).toBeNull();
});

test("a title never tried has no next try and no '?', and its History says nothing has happened", async () => {
  await open(house({ nextSearchAt: null, history: [], historySummary: "" }));
  const main = screen.getByRole("main");
  expect(
    within(main).queryByRole("button", { name: "About these attempts" }),
  ).toBeNull();
  fireEvent.click(within(main).getByRole("button", { name: "History" }));
  expect(await screen.findByText("Nothing has happened yet.")).toBeTruthy();
});

test("a dry-run movie shows the release marquee would grab and that nothing was downloaded", async () => {
  await open(
    dune({
      badge: { state: "not_found", label: "Not found" },
      history: [
        {
          id: "w1",
          at: "2026-11-18T11:00:00Z",
          kind: "would_grab",
          titleId: "movie-1",
          titleName: "Dune",
          message:
            "Would download Dune.2021.2160p.WEB-DL. Dry run is on, so nothing was.",
          retryable: false,
        },
      ],
    }),
  );
  expect(await screen.findByText("Dry run: nothing downloaded")).toBeTruthy();
  expect(
    screen.getAllByText("Would download Dune.2021.2160p.WEB-DL").length,
  ).toBeGreaterThan(0);
});

test("a title with no year shows just its kind in the facts line", async () => {
  await open(dune({ year: 0 }));
  expect(
    screen.getByRole("main").querySelector(".ts-facts")?.textContent,
  ).toMatch(/^Movie/);
  again();
  await open(house({ year: 0 }));
  expect(
    screen.getByRole("main").querySelector(".ts-facts")?.textContent,
  ).toMatch(/^Series · /);
});

test("a series has the Trailer button and dialog; a title without a trailer has neither button nor player", async () => {
  await open(house(), undefined, aboutOf({ trailerKey: "abc123" }));
  fireEvent.click(screen.getByRole("button", { name: "Trailer" }));
  expect(
    await screen.findByRole("dialog", { name: "Trailer: House" }),
  ).toBeTruthy();
  fireEvent.keyDown(document.body, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

  for (const t of [
    dune(),
    dune({
      id: "movie-2",
      tmdbId: 2,
      title: "Arrival",
      inLibrary: false,
      badge: undefined,
      monitored: undefined,
    }),
  ]) {
    again();
    await open(t);
    const main = screen.getByRole("main");
    expect(
      await within(main).findByRole("list", { name: "Scores" }),
    ).toBeTruthy();
    expect(within(main).queryByRole("button", { name: /trailer/i })).toBeNull();
  }
});

test("a monitored title with no badge leads with Search now; an unmonitored one leads with Monitor and monitors on the press", async () => {
  await open(dune({ badge: { state: "missing", label: "Not monitored" } }));
  await waitFor(() =>
    expect(actions(screen.getByRole("main"))).toEqual([
      "Search now",
      "Monitored",
      "More actions",
    ]),
  );
  again();
  const title = dune({
    id: "movie-2",
    tmdbId: 2,
    title: "Inception",
    monitored: false,
    badge: { state: "missing", label: "Not monitored" },
  });
  await open(title, async (url, init) => {
    if (url.pathname === `/api/titles/${title.id}` && init.method === "PATCH") {
      const body = (await init.clone().json()) as { monitored: boolean };
      return json({ ...title, monitored: body.monitored });
    }
    return undefined;
  });
  const main = () => screen.getByRole("main");
  await waitFor(() =>
    expect(actions(main())).toEqual(["Monitor", "More actions"]),
  );
  fireEvent.click(within(main()).getByRole("button", { name: "Monitor" }));
  const toggle = await within(main()).findByRole("button", {
    name: "Monitored",
  });
  expect(toggle.getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(toggle);
  expect(
    await within(main()).findByRole("button", { name: "Monitor" }),
  ).toBeTruthy();
});

test("a stalled download leads with Try another and says on its row that no data came", async () => {
  const dl = queued({
    id: "dl-own",
    titleId: "movie-1",
    titleName: "Arrival",
    releaseName: "Arrival.2160p.WEB-DL",
    state: "downloading",
    percent: 40,
    bytesDone: 4 * GB,
    bytesTotal: 10 * GB,
    stalled: true,
    bytesPerSecond: 0,
  });
  await open(
    dune({
      title: "Arrival",
      badge: { state: "stalled", label: "Stuck", percent: 40 },
    }),
    (url, init) =>
      url.pathname === "/api/downloads" && init.method === "GET"
        ? json({ paused: false, downloads: [dl] })
        : undefined,
  );
  const main = screen.getByRole("main");
  await waitFor(() => expect(actions(main)[0]).toBe("Try another"));
  const progress = await screen.findByRole("region", {
    name: "Progress of Arrival",
  });
  expect(within(main).getByText(/no data from this release/i)).toBeTruthy();
  expect(
    within(progress).getByRole("button", { name: "Try another" }),
  ).toBeTruthy();
});

test("a downloading movie names its release, shows its progress, leads with Pause and Resume, and Cancel download is in its menu only", async () => {
  let dl = queued({
    id: "dl-own",
    titleId: "movie-1",
    titleName: "Interstellar",
    releaseName: "Interstellar.2160p.WEB-DL",
    state: "downloading",
    percent: 40,
  });
  await open(
    dune({
      title: "Interstellar",
      badge: { state: "downloading", label: "Downloading 40%", percent: 40 },
    }),
    (url, init) => {
      if (url.pathname === "/api/downloads" && init.method === "GET")
        return json({ paused: false, downloads: [dl] });
      if (init.method !== "POST") return undefined;
      if (url.pathname === "/api/titles/movie-1/downloads/pause") {
        dl = { ...dl, state: "paused", bytesPerSecond: 0 };
        return json({ downloads: [dl] });
      }
      if (url.pathname === "/api/titles/movie-1/downloads/resume") {
        dl = { ...dl, state: "downloading" };
        return json({ downloads: [dl] });
      }
      return undefined;
    },
  );
  const main = screen.getByRole("main");
  const progress = await screen.findByRole("region", {
    name: "Progress of Interstellar",
  });
  await within(progress).findByText(/^Interstellar\./);
  expect(
    main
      .querySelector('[role="progressbar"][aria-label="Download"]')
      ?.getAttribute("aria-valuenow"),
  ).toMatch(/^\d+$/);
  fireEvent.click(within(main).getByRole("button", { name: "Pause" }));
  await within(main).findByRole("button", { name: "Resume" });
  fireEvent.click(within(main).getByRole("button", { name: "Resume" }));
  expect(
    await within(main).findByRole("button", { name: "Pause" }),
  ).toBeTruthy();
  fireEvent.click(within(main).getByRole("button", { name: "More actions" }));
  expect(
    await within(main).findByRole("button", { name: "Cancel download" }),
  ).toBeTruthy();
  fireEvent.keyDown(document.body, { key: "Escape" });

  again();
  await open(dune({ badge: { state: "missing", label: "Missing" } }));
  const main2 = screen.getByRole("main");
  fireEvent.click(within(main2).getByRole("button", { name: "More actions" }));
  expect(
    within(main2).queryByRole("button", { name: "Cancel download" }),
  ).toBeNull();
  fireEvent.keyDown(document.body, { key: "Escape" });

  again();
  await open(
    dune({
      id: "movie-2",
      tmdbId: 2,
      title: "Sinners",
      inLibrary: false,
      badge: undefined,
      monitored: undefined,
    }),
  );
  const main3 = screen.getByRole("main");
  expect(
    await within(main3).findByRole("button", { name: "Add" }),
  ).toBeTruthy();
  expect(
    within(main3).queryByRole("region", { name: /^Progress of / }),
  ).toBeNull();
});

test("a running download names every step and where it is among them", async () => {
  const dl = queued({
    id: "dl-own",
    titleId: "movie-1",
    titleName: "Interstellar",
    releaseName: "Interstellar.2160p.WEB-DL",
    state: "downloading",
    percent: 40,
  });
  await open(
    dune({
      title: "Interstellar",
      badge: { state: "downloading", label: "Downloading 40%", percent: 40 },
    }),
    (url, init) =>
      url.pathname === "/api/downloads" && init.method === "GET"
        ? json({ paused: false, downloads: [dl] })
        : undefined,
  );
  const progress = await screen.findByRole("region", {
    name: "Progress of Interstellar",
  });
  await within(progress).findByText(dl.releaseName, {
    selector: ".fr-release",
  });
  const labels = [
    ...progress.querySelectorAll("ol.wkf-track li .wkf-label"),
  ].map((e) => e.textContent);
  expect(labels).toHaveLength(4);
  expect(labels[0]).toMatch(/^Search, done · /);
  expect(labels[1]).toMatch(/^Release, done · /);
  expect(labels[2]).toBe("Download, in progress");
  expect(labels[3]).toBe("Library, not yet");
});

test("a title that is not moving shows no steps", async () => {
  await open(dune());
  const main = screen.getByRole("main");
  expect(
    within(main).getByRole("button", { name: "More actions" }),
  ).toBeTruthy();
  expect(within(main).queryByRole("list", { name: "Steps" })).toBeNull();
});

test("a title opened while its download is paused leads with Resume and reads Paused", async () => {
  const dl = queued({
    id: "dl-own",
    titleId: "movie-1",
    titleName: "Interstellar",
    releaseName: "Interstellar.2160p.WEB-DL",
    state: "paused",
    percent: 40,
    bytesDone: 4 * GB,
    bytesTotal: 10 * GB,
    bytesPerSecond: 0,
  });
  await open(
    dune({
      title: "Interstellar",
      badge: { state: "downloading", label: "Downloading 40%", percent: 40 },
    }),
    (url, init) =>
      url.pathname === "/api/downloads" && init.method === "GET"
        ? json({ paused: false, downloads: [dl] })
        : undefined,
  );
  const main = screen.getByRole("main");
  expect(
    await within(main).findByRole("button", { name: "Resume" }),
  ).toBeTruthy();
  expect(
    await within(main).findByRole("button", {
      name: /^Interstellar, Paused at 40%/,
    }),
  ).toBeTruthy();
  const progress = within(main).getByRole("region", {
    name: /^Progress of /,
  });
  await waitFor(() =>
    expect(progress.querySelector("[aria-live]")?.textContent).toBe("Paused"),
  );
  expect(within(progress).queryByText(/Downloading/)).toBeNull();
});

test("a Resume the server leaves paused (Pause all is on) keeps Resume and the row's Paused in step", async () => {
  const dl = queued({
    id: "dl-own",
    titleId: "movie-1",
    titleName: "Interstellar",
    releaseName: "Interstellar.2160p.WEB-DL",
    state: "paused",
    percent: 40,
    bytesDone: 4 * GB,
    bytesTotal: 10 * GB,
    bytesPerSecond: 0,
  });
  await open(
    dune({
      title: "Interstellar",
      badge: { state: "downloading", label: "Downloading 40%", percent: 40 },
    }),
    (url, init) => {
      if (url.pathname === "/api/downloads" && init.method === "GET")
        return json({ paused: false, downloads: [dl] });
      if (
        url.pathname === "/api/titles/movie-1/downloads/resume" &&
        init.method === "POST"
      )
        return json({ downloads: [dl] });
      return undefined;
    },
  );
  const main = screen.getByRole("main");
  const resume = await within(main).findByRole("button", {
    name: "Resume",
  });
  fireEvent.click(resume);
  await waitFor(() =>
    expect(
      within(main).getByRole("button", {
        name: /^Interstellar, Paused at 40%/,
      }),
    ).toBeTruthy(),
  );
  await waitFor(() => expect(resume.getAttribute("aria-busy")).toBe("false"));
  expect(within(main).queryByRole("button", { name: "Pause" })).toBeNull();
});

test("only an episode that is moving carries the steps, under its own row", async () => {
  const title = patchEpisodes(house(), {
    s04e03: { state: "downloading", percent: 40 },
    s04e04: { state: "downloading", percent: 40 },
  });
  const downloads = [episodeDl("s04e03"), episodeDl("s04e04")];
  await open(title, (url, init) =>
    url.pathname === "/api/downloads" && init.method === "GET"
      ? json({ paused: false, downloads })
      : undefined,
  );
  await waitFor(() =>
    expect(
      screen.getAllByRole("region", { name: /^Progress of / }),
    ).toHaveLength(2),
  );
  const flows = screen.getAllByRole("region", { name: /^Progress of / });
  expect(flows.map((f) => f.getAttribute("aria-label"))).toEqual([
    "Progress of S04E03 You Don't Want to Know",
    "Progress of S04E04 Sex Kills",
  ]);
  const download = [...flows[0].querySelectorAll("li.wkf-step")].find((li) =>
    li.textContent?.startsWith("Download"),
  );
  expect(download?.getAttribute("data-status")).toBe("live");
});

test("every episode a multi-episode file covers shows its download, and the stalled ones can try another", async () => {
  const cancels: string[] = [];
  const title = patchEpisodes(house(), {
    s04e02: { state: "stalled" },
    s04e03: { state: "stalled" },
  });
  const downloads = [
    episodeDl("s04e02", {
      covers: ["s04e02", "s04e03"],
      stalled: true,
      bytesPerSecond: 0,
    }),
  ];
  await open(title, (url, init) => {
    if (url.pathname === "/api/downloads" && init.method === "GET")
      return json({ paused: false, downloads });
    if (
      url.pathname === "/api/downloads/dl-s04e02/cancel" &&
      init.method === "POST"
    ) {
      cancels.push(url.pathname);
      return new Response(null, { status: 204 });
    }
    return undefined;
  });
  const episodes = await screen.findByRole("region", { name: "Episodes" });
  for (const code of ["S04E02", "S04E03"]) {
    const flow = await within(episodes).findByRole("region", {
      name: new RegExp(`^Progress of ${code} `),
    });
    await within(flow).findByText("House.S04E02-GRP", {
      selector: ".fr-release",
    });
    expect(within(flow).getByText(/4 of 10 GB/)).toBeTruthy();
  }
  fireEvent.click(
    within(
      within(episodes).getByRole("region", {
        name: /^Progress of S04E03 /,
      }),
    ).getByRole("button", { name: "Try another" }),
  );
  await waitFor(() =>
    expect(cancels).toEqual(["/api/downloads/dl-s04e02/cancel"]),
  );
});

test("a paused episode reads paused and its downloading neighbour does not", async () => {
  const title = patchEpisodes(house(), {
    s04e02: { state: "downloading", percent: 30 },
    s04e03: { state: "downloading", percent: 60 },
    s04e04: { state: "wanted", monitored: true },
  });
  const downloads = [
    episodeDl("s04e02", {
      state: "paused",
      percent: 30,
      bytesPerSecond: 0,
    }),
    episodeDl("s04e03", { percent: 60 }),
  ];
  await open(title, (url, init) =>
    url.pathname === "/api/downloads" && init.method === "GET"
      ? json({ paused: false, downloads })
      : undefined,
  );
  const episodes = await screen.findByRole("region", { name: "Episodes" });
  expect(await within(episodes).findByText("Paused at 30%")).toBeTruthy();
  expect(within(episodes).getByText("Downloading 60%")).toBeTruthy();
  await waitFor(() =>
    expect(
      within(episodes).getAllByRole("progressbar", { name: "Download" }),
    ).toHaveLength(2),
  );
  const bars = within(episodes).getAllByRole("progressbar", {
    name: "Download",
  });
  expect(
    bars.map((b) => b.closest(".fr-bar")?.getAttribute("data-paused") ?? null),
  ).toEqual(["true", null]);
});

test("a replacement in flight over a file on disk is grabbed as a replacement, which the API demands", async () => {
  const title = dune({
    id: "movie-687163",
    tmdbId: 687163,
    title: "Project Hail Mary",
    badge: { state: "downloading", label: "Downloading 50%", percent: 50 },
    file: {
      name: "Project Hail Mary.mkv",
      sizeBytes: 9 * GB,
      release: "Project.Hail.Mary.2026.2160p",
    },
  });
  const dl = queued({
    id: "dl-own",
    titleId: "movie-687163",
    titleName: "Project Hail Mary",
    releaseName: "Project.Hail.Mary.2026.2160p.WEB-DL",
    state: "downloading",
    percent: 40,
    bytesDone: 4 * GB,
    bytesTotal: 10 * GB,
  });
  const grabs: unknown[] = [];
  await open(title, async (url, init) => {
    if (url.pathname === "/api/downloads" && init.method === "GET")
      return json({ paused: false, downloads: [dl] });
    if (
      url.pathname === "/api/titles/movie-687163/releases" &&
      init.method === "GET"
    )
      return json(rels);
    if (url.pathname.endsWith("/grab") && init.method === "POST") {
      grabs.push(await init.clone().json());
      return json(queued({ titleId: "movie-687163" }), 202);
    }
    return undefined;
  });
  const main = screen.getByRole("main");
  await within(main).findByRole("region", {
    name: "Progress of Project Hail Mary",
  });
  fireEvent.click(within(main).getByRole("button", { name: /\. Releases$/ }));
  fireEvent.click(
    await within(main).findByRole("button", { name: "Choose release" }),
  );
  await screen.findByRole("table", { name: /^Releases for/ });
  fireEvent.click(
    within(main).getByRole("button", {
      name: "Replace file Dune.2021.2160p.WEB-DL",
    }),
  );
  await waitFor(() => expect(grabs).toEqual([{ replace: true }]));
  expect(await within(main).findByText("Queued", { exact: true })).toBeTruthy();
});

const FILE = {
  name: "Project Hail Mary.mkv",
  sizeBytes: 9 * GB,
  release: "Project.Hail.Mary.2026.2160p.WEB-DL",
};
const hail = (over: Partial<Title> = {}) =>
  dune({
    id: "movie-687163",
    tmdbId: 687163,
    title: "Project Hail Mary",
    badge: { state: "downloaded", label: "Downloaded" },
    file: FILE,
    ...over,
  });

test("a movie recheck that finds its file gone says so", async () => {
  const title = hail();
  await open(title, (url, init) =>
    url.pathname === `/api/titles/${title.id}/rescan` && init.method === "POST"
      ? json({
          ...title,
          file: undefined,
          badge: { state: "missing", label: "Missing" },
        })
      : undefined,
  );
  const main = screen.getByRole("main");
  fireEvent.click(within(main).getByRole("button", { name: "More actions" }));
  fireEvent.click(within(main).getByRole("button", { name: "Recheck file" }));
  await waitFor(() =>
    expect(document.querySelector(".toast")?.textContent).toBe(
      "Rescanned “Project Hail Mary”: its file is gone from disk.",
    ),
  );
});

test("a recheck that changes nothing says so", async () => {
  const title = hail();
  await open(title, (url, init) =>
    url.pathname === `/api/titles/${title.id}/rescan` && init.method === "POST"
      ? json(title)
      : undefined,
  );
  const main = screen.getByRole("main");
  fireEvent.click(within(main).getByRole("button", { name: "More actions" }));
  fireEvent.click(within(main).getByRole("button", { name: "Recheck file" }));
  await waitFor(() =>
    expect(document.querySelector(".toast")?.textContent).toBe(
      "Rescanned “Project Hail Mary”. Nothing changed.",
    ),
  );
});

test("a title outside the library has no Recheck", async () => {
  await open(
    dune({
      id: "movie-1233413",
      tmdbId: 1233413,
      title: "Sinners",
      inLibrary: false,
      badge: undefined,
      monitored: undefined,
    }),
  );
  const main = screen.getByRole("main");
  expect(within(main).getByRole("button", { name: "Add" })).toBeTruthy();
  fireEvent.click(within(main).getByRole("button", { name: "More actions" }));
  expect(within(main).queryByRole("button", { name: /^Recheck/ })).toBeNull();
});

async function wrongMovie(reSearchAnswer = true) {
  const calls: { path: string; body: unknown }[] = [];
  const title = hail();
  await open(title, async (url, init) => {
    if (url.pathname.endsWith("/releases") && init.method === "GET")
      return json(rels);
    if (
      url.pathname === `/api/titles/${title.id}/wrong-file` &&
      init.method === "POST"
    ) {
      calls.push({ path: url.pathname, body: await init.clone().json() });
      return json({
        ...title,
        file: undefined,
        badge: { state: "missing", label: "Missing" },
      });
    }
    return undefined;
  });
  const main = screen.getByRole("main");
  fireEvent.click(
    within(main).getByRole("button", {
      name: /^Project Hail Mary, .*\. Releases$/,
    }),
  );
  await screen.findByRole("table", { name: /^Releases for/ });
  fireEvent.click(
    within(main).getByRole("button", { name: "This file is wrong" }),
  );
  const ask = within(main).getByRole("group", { name: "Wrong file" });
  void reSearchAnswer;
  return { main, calls, ask };
}

test("Delete, search again on a wrong movie file deletes it and searches for another", async () => {
  const { main, calls, ask } = await wrongMovie();
  fireEvent.click(
    within(ask).getByRole("button", { name: "Delete, search again" }),
  );
  await waitFor(() =>
    expect(document.querySelector(".toast")?.textContent).toBe(
      "Deleted the file for “Project Hail Mary”. Searching again.",
    ),
  );
  expect(calls).toEqual([
    {
      path: "/api/titles/movie-687163/wrong-file",
      body: { reSearch: true },
    },
  ]);
  await waitFor(() =>
    expect(
      within(main).queryByRole("button", { name: "This file is wrong" }),
    ).toBeNull(),
  );
});

test("Delete, choose myself on a wrong movie file deletes it without a search and keeps the releases to choose from", async () => {
  const { main, calls, ask } = await wrongMovie();
  fireEvent.click(
    within(ask).getByRole("button", { name: "Delete, choose myself" }),
  );
  expect(
    await within(main).findByRole("button", {
      name: "Download Dune.2021.2160p.WEB-DL",
    }),
  ).toBeTruthy();
  expect(calls).toEqual([
    {
      path: "/api/titles/movie-687163/wrong-file",
      body: { reSearch: false },
    },
  ]);
});

test("a rejected release that can be overridden says Replace anyway when the movie has a file", async () => {
  await open(hail(), (url, init) =>
    url.pathname.endsWith("/releases") && init.method === "GET"
      ? json(rels)
      : undefined,
  );
  const main = screen.getByRole("main");
  fireEvent.click(
    within(main).getByRole("button", {
      name: /^Project Hail Mary, .*\. Releases$/,
    }),
  );
  await screen.findByRole("table", { name: /^Releases for/ });
  fireEvent.click(
    within(main).getByRole("button", { name: "Rejected releases, 3" }),
  );
  const replace = await within(main).findByRole("button", {
    name: "Replace anyway Dune.2021.1080p.WEB",
  });
  expect(replace.textContent).toBe("Replace anyway");
  expect(
    within(main).queryAllByRole("button", { name: /^Download anyway/ }),
  ).toHaveLength(0);
});

test("a missing movie says Download and does not ask to replace", async () => {
  const bodies: unknown[] = [];
  await open(dune(), async (url, init) => {
    if (url.pathname.endsWith("/releases") && init.method === "GET")
      return json(rels);
    if (url.pathname.endsWith("/grab") && init.method === "POST") {
      const text = await init.clone().text();
      bodies.push(text ? JSON.parse(text) : null);
      return json(queued({ titleId: "movie-1" }), 202);
    }
    return undefined;
  });
  const main = screen.getByRole("main");
  await within(main).findByRole("button", { name: /\. Releases$/ });
  fireEvent.click(within(main).getByRole("button", { name: /\. Releases$/ }));
  await screen.findByRole("table", { name: /^Releases for/ });
  fireEvent.click(
    within(main).getByRole("button", {
      name: "Download Dune.2021.2160p.WEB-DL",
    }),
  );
  await waitFor(() => expect(bodies).toHaveLength(1));
  expect(bodies[0]).toBeNull();
  expect(
    within(main).queryAllByRole("button", { name: /^Replace/ }),
  ).toHaveLength(0);
});

test("an episode on disk: Wrong file names it, warns about episodes sharing its file, and a grab replaces it", async () => {
  const base = house();
  const title = {
    ...base,
    seasons: base.seasons.map((s) =>
      s.number === 4
        ? {
            ...s,
            episodes: s.episodes.map((e) =>
              e.id === "s04e01" || e.id === "s04e02"
                ? {
                    ...e,
                    state: "downloaded" as const,
                    sharedEpisodes: ["s04e01", "s04e02"],
                  }
                : e,
            ),
          }
        : s,
    ),
  };
  const grabs: unknown[] = [];
  const wrong: string[] = [];
  await open(title, async (url, init) => {
    if (url.pathname.endsWith("/releases") && init.method === "GET")
      return json(rels);
    if (url.pathname.endsWith("/grab") && init.method === "POST") {
      grabs.push(await init.clone().json());
      return json(queued({ titleId: "series-2" }), 202);
    }
    if (url.pathname.includes("/wrong-file")) {
      wrong.push(url.pathname);
      return json({ error: "unexpected" }, 500);
    }
    return undefined;
  });
  const main = screen.getByRole("main");
  const row = await within(main).findByRole("button", {
    name: /^S04E01 Alone, on disk/,
  });
  fireEvent.click(row);
  await screen.findByRole("table", { name: /^Releases for/ });
  const replace = await within(main).findAllByRole("button", {
    name: /^Replace file /,
  });
  expect(replace.length).toBeGreaterThan(0);
  fireEvent.click(
    within(main).getByRole("button", { name: "This file is wrong" }),
  );
  const ask = within(main).getByRole("group", { name: "Wrong file" });
  expect(ask.textContent).toMatch(/Delete S04E01 Alone and its subtitles/);
  expect(ask.textContent).toMatch(/This file also holds S04E02 Big Baby/);
  expect(ask.textContent).toMatch(/Deleting it removes them too/);
  expect(wrong).toEqual([]);
  fireEvent.click(within(ask).getByRole("button", { name: "Cancel" }));
  expect(within(main).queryByRole("group", { name: "Wrong file" })).toBeNull();
  fireEvent.click(replace[0]);
  await waitFor(() => expect(grabs).toHaveLength(1));
  expect(grabs[0]).toMatchObject({
    replace: true,
    episode: expect.any(String),
  });
});

test("an episode that is not downloaded has no Wrong file", async () => {
  await open(house(), (url, init) =>
    url.pathname.endsWith("/releases") && init.method === "GET"
      ? json(rels)
      : undefined,
  );
  const main = screen.getByRole("main");
  fireEvent.click(
    within(main).getByRole("button", {
      name: /^S04E02 Big Baby, Nothing found/,
    }),
  );
  await screen.findByRole("table", { name: /^Releases for/ });
  expect(
    within(main).queryByRole("button", { name: "This file is wrong" }),
  ).toBeNull();
});

async function wrongEpisode() {
  const sent: unknown[] = [];
  let lists = 0;
  const title = house();
  await open(title, async (url, init) => {
    if (
      url.pathname === `/api/titles/${title.id}/releases` &&
      init.method === "GET"
    ) {
      lists++;
      return json(rels);
    }
    if (
      url.pathname === `/api/titles/${title.id}/episodes/s04e01/wrong-file` &&
      init.method === "POST"
    ) {
      sent.push(await init.clone().json());
      return json(title);
    }
    return undefined;
  });
  const main = screen.getByRole("main");
  fireEvent.click(
    await within(main).findByRole("button", {
      name: /^S04E01 Alone, on disk/,
    }),
  );
  await screen.findByRole("table", { name: /^Releases for/ });
  fireEvent.click(
    within(main).getByRole("button", { name: "This file is wrong" }),
  );
  const ask = within(main).getByRole("group", { name: "Wrong file" });
  expect(ask.textContent).toMatch(/Delete S04E01 Alone and its subtitles/);
  return { main, ask, sent, lists: () => lists };
}

test("Delete, search again on an episode's wrong file deletes that file and says so", async () => {
  const { ask, sent } = await wrongEpisode();
  fireEvent.click(
    within(ask).getByRole("button", { name: "Delete, search again" }),
  );
  await waitFor(() =>
    expect(document.querySelector(".toast")?.textContent).toBe(
      "Deleted the file for S04E01 Alone. Searching again.",
    ),
  );
  expect(sent).toEqual([{ reSearch: true }]);
});

test("Delete, choose myself on an episode's wrong file keeps its releases open for choosing", async () => {
  const { main, ask, sent, lists } = await wrongEpisode();
  fireEvent.click(
    within(ask).getByRole("button", { name: "Delete, choose myself" }),
  );
  await waitFor(() => expect(lists()).toBe(2));
  expect(sent).toEqual([{ reSearch: false }]);
  expect(
    within(main).getByRole("table", { name: /^Releases for/ }),
  ).toBeTruthy();
});

test("a title marked earlier says so on its page and offers Undo", async () => {
  const title = dune({
    id: "movie-1233413",
    tmdbId: 1233413,
    title: "Sinners",
    inLibrary: false,
    badge: undefined,
    monitored: undefined,
  });
  await open(
    title,
    (url, init) =>
      url.pathname === `/api/titles/${title.id}/not-interested` &&
      (init.method === "DELETE" || init.method === "PUT")
        ? new Response(null, { status: 204 })
        : undefined,
    aboutOf({ notInterested: true }),
  );
  const main = screen.getByRole("main");
  expect(within(main).getAllByText(/not interested/i).length).toBeGreaterThan(
    0,
  );
  fireEvent.click(within(main).getByRole("button", { name: "More actions" }));
  expect(
    within(main).queryByRole("button", { name: "Not interested" }),
  ).toBeNull();
  fireEvent.keyDown(document.body, { key: "Escape" });
  fireEvent.click(within(main).getByRole("button", { name: "Undo" }));
  expect(
    await within(main).findByRole("button", { name: "More actions" }),
  ).toBeTruthy();
  fireEvent.click(within(main).getByRole("button", { name: "More actions" }));
  expect(
    await within(main).findByRole("button", { name: "Not interested" }),
  ).toBeTruthy();
});

test("clearing the filter shows the row it hid shut, without asking for releases again", async () => {
  let asked = 0;
  await open(house(), (url, init) => {
    if (url.pathname.endsWith("/releases") && init.method === "GET") {
      asked++;
      return json({ candidates: [], dropped: [] });
    }
    return undefined;
  });
  const main = screen.getByRole("main");
  fireEvent.click(
    await within(main).findByRole("button", { name: /^S04E01 Alone/ }),
  );
  await screen.findByText(/No releases for/);
  const filter = within(main).getByRole("button", {
    name: "Only episodes not downloaded",
  });
  fireEvent.click(filter);
  await waitFor(() =>
    expect(
      within(main).queryByRole("button", { name: /^S04E01 Alone/ }),
    ).toBeNull(),
  );
  fireEvent.click(filter);
  const row = await within(main).findByRole("button", {
    name: /^S04E01 Alone/,
  });
  expect(row.getAttribute("aria-expanded")).toBe("false");
  expect(asked).toBe(1);
});

test("a downloaded episode shows its file's marks, size and pick on the row", async () => {
  const series = house({
    seasons: [
      {
        number: 1,
        badge: { state: "downloaded", label: "Downloaded" },
        episodes: [
          {
            id: "s01e01",
            number: 1,
            name: "Pilot",
            airDate: "2004-09-04",
            monitored: true,
            state: "downloaded",
            file: {
              name: "House - S01E01 - Pilot [Bluray-1080p].mkv",
              sizeBytes: 3758096384,
              release: "House.S01E01.1080p.BluRay.DTS-HD.MA.5.1.x264-SPARKS",
              quality: "BluRay",
              resolution: "1080p",
              tags: ["dts-hd", "avc"],
              importedAt: "2026-09-14T02:00:00Z",
              pick: true,
            },
          },
        ],
      },
    ],
  });
  await open(series, (url, init) =>
    url.pathname.endsWith("/releases") && init.method === "GET"
      ? json({ candidates: [], dropped: [] })
      : undefined,
  );
  const main = screen.getByRole("main");
  fireEvent.click(await screen.findByRole("tab", { name: /^S1, season 1/ }));
  const row = await within(main).findByRole("button", {
    name: /^S01E01 Pilot, 1080p, BluRay, DTS-HD, [\d.]+ GB, marquee’s pick\. Releases$/,
  });
  expect([...row.querySelectorAll(".fmt")].map((e) => e.textContent)).toEqual([
    "1080p",
    "BluRay",
    "DTS-HD",
  ]);
  expect(row.textContent).toMatch(/[\d.]+ GB/);
  fireEvent.click(row);
  expect(
    await screen.findByText("House - S01E01 - Pilot [Bluray-1080p].mkv"),
  ).toBeTruthy();
});

test("a title whose files subfit does not list wears no subtitle badge", async () => {
  let asked = false;
  await open(hail(), (url, init) => {
    if (
      url.pathname === "/api/titles/movie-687163/subtitles" &&
      init.method === "GET"
    ) {
      asked = true;
      return json({ files: [] });
    }
    return undefined;
  });
  const main = screen.getByRole("main");
  await waitFor(() => expect(asked).toBe(true));
  expect(within(main).queryByRole("button", { name: /^Subtitles/ })).toBeNull();
});
