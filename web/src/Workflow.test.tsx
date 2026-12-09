// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Download, Episode, ProgressEvent, Title } from "./api/types";
import { aboutOf, dune, house } from "./fixtures";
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
  watched = /^Progress of /;
});

const open = async (title: Title) => {
  setupApp(titleApi(title, undefined, aboutOf()), `#/title/${title.id}`);
  await screen.findByRole("heading", { name: title.title, level: 1 });
};

// A series can have several episodes in flight; a test names the one it watches.
let watched = /^Progress of /;
const flow = () => screen.getByRole("region", { name: watched });
const steps = () =>
  within(within(flow()).getByRole("list", { name: "Steps" })).getAllByRole(
    "listitem",
  );

const downloading = dune({
  badge: { state: "downloading", label: "Downloading 40%", percent: 40 },
});

test("a running download names every step and where it is among them", async () => {
  await open(downloading);
  expect(
    steps().map((li) => li.querySelector(".wkf-label")!.textContent),
  ).toEqual([
    "Search, done · found a release",
    "Release, done · Chosen",
    "Download, in progress",
    "Library, not yet",
  ]);
});

test("each step behind a title is a button named for what happened there, and a tap opens its tip", async () => {
  await open(downloading);
  const dots = within(flow()).getAllByRole("button", { name: / · / });
  expect(dots[0].textContent).toBe("Search, done · found a release");

  const pill = () => document.querySelector(".tip")?.textContent ?? null;
  fireEvent.click(dots[0]);
  expect(pill()).toBe("Search · found a release");
  fireEvent.keyDown(dots[0], { key: "Escape" });
  expect(pill()).toBeNull();
  fireEvent.click(dots[0]);
  fireEvent.blur(dots[0]);
  expect(pill()).toBeNull();
});

test("a title that is not moving shows no steps", async () => {
  await open(
    dune({ badge: { state: "wanted", label: "Wanted" }, history: [] }),
  );
  expect(screen.queryByRole("list", { name: "Steps" })).toBeNull();
});

const GB = 1024 ** 3;

const fetching = (over: Partial<Download> = {}): Download => ({
  id: "d1",
  titleId: "movie-1",
  titleName: "Dune",
  releaseName: "Dune.2021.1080p.BluRay-GRP",
  state: "downloading",
  percent: 40,
  bytesDone: 4 * GB,
  bytesTotal: 10 * GB,
  stalled: false,
  bytesPerSecond: 1024 ** 2,
  ...over,
});

const inFlight = dune({
  badge: { state: "downloading", label: "Downloading 40%", percent: 40 },
});

// A page open on a running download; `now` is what the server would answer next.
async function watch(title: Title, download: Download) {
  const now = { title, download };
  const { calls } = setupApp(
    titleApi(
      title,
      (url) => {
        if (url.pathname === "/api/downloads")
          return json({ paused: false, downloads: [now.download] });
        if (url.pathname === `/api/titles/${title.id}`) return json(now.title);
        return undefined;
      },
      aboutOf(),
    ),
    `#/title/${title.id}`,
  );
  await screen.findByRole("heading", { name: title.title, level: 1 });
  await within(flow()).findByText(download.releaseName, {
    selector: ".fr-release",
  });
  await waitFor(() => expect(FakeEventSource.open()).toHaveLength(1));
  const reads = () =>
    calls.filter((u) => u.pathname === "/api/downloads").length;
  return { now, reads };
}

const emit = (name: string, data: unknown) =>
  act(() => FakeEventSource.open()[0].emit(name, data));

const progress = (over: Partial<ProgressEvent> = {}) =>
  emit("progress", {
    downloadId: "d1",
    titleId: "movie-1",
    state: "downloading",
    percent: 61,
    bytesDone: 6 * GB,
    bytesTotal: 10 * GB,
    bytesPerSecond: 2 * 1024 ** 2,
    ...over,
  });

const rows = () => screen.getByRole("region", { name: /^(File|Episodes)$/ });

const head = (text: string) => within(rows()).findByText(text);

const barAt = () =>
  within(rows())
    .getByRole("progressbar", { name: "Download" })
    .getAttribute("aria-valuenow");

const figures = () => flow().querySelector(".fr-num")!.textContent;

const said = (text: string) =>
  within(flow()).findByText(text, { selector: ".sr" });

test("a movie's percent and bar follow progress events", async () => {
  await watch(inFlight, fetching());

  progress();

  await head("Downloading 61%");
  expect(barAt()).toBe("61");
});

test("bytes, speed and time left follow progress events without reading the queue again", async () => {
  const { reads } = await watch(inFlight, fetching());
  const before = reads();

  progress({ percent: 50, bytesDone: 5 * GB });
  progress();

  expect(figures()).toBe("6 of 10 GB · 2 MB/s · 34 min left");
  expect(reads()).toBe(before);
});

test("progress of another title or download leaves this one alone", async () => {
  await watch(inFlight, fetching());

  progress({ titleId: "movie-9", downloadId: "d9" });

  expect(barAt()).toBe("40");
  expect(figures()).toContain("4 of 10 GB");
});

test("a series episode's row and bar follow its progress events", async () => {
  watched = /^Progress of S04E03 /;
  await watch(
    house(),
    fetching({
      titleId: "series-2",
      episode: "s04e03",
      releaseName: "House.S04E03-GRP",
    }),
  );

  progress({ titleId: "series-2", episode: "s04e03" });

  await head("Downloading 61%");
  expect(barAt()).toBe("61");
  expect(figures()).toContain("6 of 10 GB");
});

test("a pause and a resume made elsewhere show without a reload", async () => {
  const { now } = await watch(inFlight, fetching());

  now.download = fetching({ state: "paused", bytesPerSecond: 0 });
  progress({ state: "paused", percent: 40, bytesPerSecond: 0 });

  await head("Paused at 40%");
  expect(screen.getByRole("button", { name: "Resume" })).toBeTruthy();

  now.download = fetching();
  progress();

  await head("Downloading 61%");
  expect(await screen.findByRole("button", { name: "Pause" })).toBeTruthy();
});

test("checking and importing show as soon as the event says so", async () => {
  await watch(inFlight, fetching());

  progress({ state: "verifying", percent: 100, bytesPerSecond: 0 });
  await said("Checking the file");

  progress({ state: "importing", percent: 100, bytesPerSecond: 0 });
  await said("Checking the file");
});

test("a stall and then the finished file show when the title changes", async () => {
  const { now } = await watch(inFlight, fetching());

  now.title = dune({ badge: { state: "stalled", label: "Stalled" } });
  now.download = fetching({ stalled: true, bytesPerSecond: 0 });
  emit("title", { titleId: "movie-1" });
  await head("Stalled at 40%");

  now.title = dune({
    badge: { state: "downloaded", label: "Downloaded" },
    file: {
      name: "Dune.mkv",
      sizeBytes: 9 * GB,
      release: "Dune.2021.1080p.BluRay-GRP",
    },
  });
  emit("title", { titleId: "movie-1" });
  await waitFor(() =>
    expect(screen.queryByRole("list", { name: "Steps" })).toBeNull(),
  );
  expect(within(rows()).getByText("9 GB", { exact: false })).toBeTruthy();
});

test("a reconnected stream catches up with the queue", async () => {
  const { now } = await watch(inFlight, fetching());
  const stream = FakeEventSource.open()[0];
  act(() => stream.open());

  now.title = dune({
    badge: { state: "downloading", label: "Downloading 80%", percent: 80 },
  });
  now.download = fetching({ percent: 80, bytesDone: 8 * GB });
  act(() => stream.open());

  await head("Downloading 80%");
  expect(barAt()).toBe("80");
  expect(figures()).toContain("8 of 10 GB");
});

test("a download that replaced the one on screen is read once and named", async () => {
  const { now, reads } = await watch(inFlight, fetching());
  const before = reads();

  now.download = fetching({ id: "d2", releaseName: "Dune.2021.720p.WEB-NEW" });
  progress({ downloadId: "d2" });

  await within(flow()).findByText("Dune.2021.720p.WEB-NEW", {
    selector: ".fr-release",
  });
  expect(reads()).toBe(before + 1);
});

// House's season 4 with the named episodes set to a state; the rest keep theirs.
const season4 = (over: Record<string, Partial<Episode>>): Title => {
  const t = house();
  return {
    ...t,
    seasons: t.seasons.map((s) =>
      s.number !== 4
        ? s
        : {
            ...s,
            episodes: s.episodes.map((e) => ({ ...e, ...over[e.id] })),
          },
    ),
  };
};

const moving = (percent = 40): Partial<Episode> => ({
  state: "downloading",
  percent,
});

const episodeDl = (episode: string, over: Partial<Download> = {}): Download =>
  fetching({
    id: `dl-${episode}`,
    titleId: "series-2",
    episode,
    releaseName: `House.${episode.toUpperCase()}-GRP`,
    ...over,
  });

// A page open on a season whose queue is `downloads`, with every row's flow on screen.
async function watchSeason(
  title: Title,
  downloads: Download[],
  shown = downloads.length,
) {
  const { calls } = setupApp(
    titleApi(
      title,
      (url) =>
        url.pathname === "/api/downloads"
          ? json({ paused: false, downloads })
          : undefined,
      aboutOf(),
    ),
    `#/title/${title.id}`,
  );
  await screen.findByRole("heading", { name: title.title, level: 1 });
  await waitFor(() =>
    expect(
      within(rows()).getAllByText(/^House\.S04E\d+-GRP$/, {
        selector: ".fr-release",
      }),
    ).toHaveLength(shown),
  );
  await waitFor(() => expect(FakeEventSource.open()).toHaveLength(1));
  return {
    reads: () => calls.filter((u) => u.pathname === "/api/downloads").length,
  };
}

const episodeFlow = (name: RegExp) =>
  within(rows()).getByRole("region", { name });

test("a downloading movie reads the queue once", async () => {
  const { reads } = await watch(inFlight, fetching());

  expect(reads()).toBe(1);
});

test("a season pack with several episodes in flight reads the queue once, and again once on reconnect", async () => {
  const { reads } = await watchSeason(
    season4({ s04e02: moving(), s04e03: moving(), s04e04: moving() }),
    [episodeDl("s04e02"), episodeDl("s04e03"), episodeDl("s04e04")],
  );
  expect(reads()).toBe(1);

  act(() => FakeEventSource.open()[0].open());
  act(() => FakeEventSource.open()[0].open());
  await waitFor(() => expect(reads()).toBe(2));
  expect(reads()).toBe(2);
});

test("progress of one episode moves its row alone and reads nothing", async () => {
  const { reads } = await watchSeason(
    season4({ s04e02: moving(), s04e03: moving() }),
    [episodeDl("s04e02"), episodeDl("s04e03")],
  );

  progress({
    downloadId: "dl-s04e03",
    titleId: "series-2",
    episode: "s04e03",
  });

  await waitFor(() =>
    expect(
      within(episodeFlow(/^Progress of S04E03 /)).getByText(/6 of 10 GB/),
    ).toBeTruthy(),
  );
  expect(
    within(episodeFlow(/^Progress of S04E02 /)).getByText(/4 of 10 GB/),
  ).toBeTruthy();
  expect(reads()).toBe(1);
});

test("every episode a multi-episode file covers shows its download, and the stalled ones can try another", async () => {
  const stalled: Partial<Episode> = { state: "stalled" };
  const { writes } = setupApp(
    titleApi(
      season4({ s04e02: stalled, s04e03: stalled }),
      (url, init) => {
        if (url.pathname === "/api/downloads")
          return json({
            paused: false,
            downloads: [
              episodeDl("s04e02", {
                covers: ["s04e02", "s04e03"],
                stalled: true,
                bytesPerSecond: 0,
              }),
            ],
          });
        if (init.method === "POST" && url.pathname.endsWith("/cancel"))
          return new Response(null, { status: 204 });
        return undefined;
      },
      aboutOf(),
    ),
    "#/title/series-2",
  );
  await screen.findByRole("heading", { name: "House", level: 1 });

  for (const code of ["S04E02", "S04E03"]) {
    const row = await within(rows()).findByRole("region", {
      name: new RegExp(`^Progress of ${code} `),
    });
    await within(row).findByText("House.S04E02-GRP", {
      selector: ".fr-release",
    });
    expect(within(row).getByText(/4 of 10 GB/)).toBeTruthy();
  }

  fireEvent.click(
    within(episodeFlow(/^Progress of S04E03 /)).getByRole("button", {
      name: "Try another",
    }),
  );
  await waitFor(() =>
    expect(writes).toEqual([
      {
        method: "POST",
        path: "/api/downloads/dl-s04e02/cancel",
        body: undefined,
      },
    ]),
  );
});

test("progress of a multi-episode download moves every episode it covers", async () => {
  await watchSeason(
    season4({ s04e02: moving(), s04e03: moving() }),
    [episodeDl("s04e02", { covers: ["s04e02", "s04e03"] })],
    2,
  );
  expect(
    within(episodeFlow(/^Progress of S04E03 /)).getByText(/4 of 10 GB/),
  ).toBeTruthy();

  progress({
    downloadId: "dl-s04e02",
    titleId: "series-2",
    episode: "s04e02",
  });

  await waitFor(() =>
    expect(
      within(episodeFlow(/^Progress of S04E03 /)).getByText(/6 of 10 GB/),
    ).toBeTruthy(),
  );
});

test("a paused episode reads paused and its downloading neighbour does not", async () => {
  await watchSeason(season4({ s04e02: moving(30), s04e03: moving(60) }), [
    episodeDl("s04e02", { state: "paused", percent: 30, bytesPerSecond: 0 }),
    episodeDl("s04e03", { percent: 60 }),
  ]);

  expect(await head("Paused at 30%")).toBeTruthy();
  expect(head("Downloading 60%")).toBeTruthy();
  const bars = within(rows()).getAllByRole("progressbar", { name: "Download" });
  expect(
    bars.map((b) => b.closest(".fr-bar")?.getAttribute("data-paused") ?? null),
  ).toEqual(["true", null]);
});
