// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Download, HistoryEntry, TitleSummary } from "./api/types";
import { FakeEventSource, json, setupApp } from "./testkit";

const dune: Download = {
  id: "dl-1",
  titleId: "movie-1",
  titleName: "Dune: Part Two",
  releaseName: "Dune.Part.Two.2024.2160p.WEB-DL",
  state: "downloading",
  percent: 43,
  bytesDone: 9_234_179_072,
  bytesTotal: 21_474_836_480,
  stalled: false,
  bytesPerSecond: 0,
};
const arrival: Download = {
  id: "dl-2",
  titleId: "movie-2",
  titleName: "Arrival",
  releaseName: "Arrival.2016.1080p.BluRay",
  state: "downloading",
  percent: 12,
  bytesDone: 1_030_792_151,
  bytesTotal: 8_589_934_592,
  stalled: true,
  bytesPerSecond: 0,
};
const local = (day: number, hour: number, minute: number) =>
  new Date(2026, 10, day, hour, minute).toISOString();

const failed: HistoryEntry = {
  id: "h-stalled",
  at: local(18, 9, 42),
  kind: "failed",
  titleId: "movie-2",
  titleName: "Arrival",
  message:
    "Arrival.2016.1080p.BluRay stalled: no data for 1 minute. Blocklisted; trying the next release.",
  reason: "stalled",
  retryable: true,
};
const fake: HistoryEntry = {
  id: "h-fake",
  at: local(18, 8, 15),
  kind: "failed",
  titleId: "movie-3",
  titleName: "Blade Runner 2049",
  message: "The release was a .exe file, not a video. Dropped before download.",
  reason: "not_video",
  retryable: false,
};
const imported: HistoryEntry = {
  id: "h-imported",
  at: local(17, 21, 5),
  kind: "imported",
  titleId: "series-4",
  titleName: "House",
  episode: "s04e01",
  message: "Imported House - S04E01 - Alone [Bluray-1080p].",
  retryable: false,
};

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 10, 18, 12, 0) });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  window.location.hash = "";
});

interface World {
  downloads: Download[];
  paused?: boolean;
  history: HistoryEntry[];
  titles: TitleSummary[];
}

function serve(
  w: World,
  extra?: (
    url: URL,
    init: Request,
  ) => Response | undefined | Promise<Response | undefined>,
) {
  return async (url: URL, init: Request) => {
    const special = await extra?.(url, init);
    if (special) return special;
    if (url.pathname === "/api/wall") return json({ items: [] });
    if (url.pathname === "/api/downloads")
      return json({ downloads: w.downloads, paused: w.paused ?? false });
    if (url.pathname === "/api/history") return json({ history: w.history });
    if (url.pathname === "/api/titles") return json({ titles: w.titles });
    return json({ error: "nope" }, 404);
  };
}

const section = (name: string) => screen.getByRole("region", { name });

test("a progress event that moves a download to verifying changes its state word and attribute", async () => {
  setupApp(serve({ downloads: [dune], history: [], titles: [] }), "#/activity");
  const card = (
    await within(
      await screen.findByRole("list", { name: "Downloads" }),
    ).findAllByRole("listitem")
  )[0];
  await waitFor(() => expect(FakeEventSource.open().length).toBe(1));

  FakeEventSource.open()[0].emit("progress", {
    downloadId: "dl-1",
    titleId: "movie-1",
    state: "verifying",
    percent: 100,
    bytesDone: 21_474_836_480,
    bytesTotal: 21_474_836_480,
    bytesPerSecond: 0,
  });

  expect(await within(card).findByText("Verifying")).toBeTruthy();
  expect(card.getAttribute("data-state")).toBe("verifying");
});

test("progress for a download the page has not seen refetches the queue; a finished title refetches everything", async () => {
  const world: World = { downloads: [dune], history: [], titles: [] };
  const { calls } = setupApp(serve(world), "#/activity");
  await screen.findByRole("list", { name: "Downloads" });
  await waitFor(() => expect(FakeEventSource.open().length).toBe(1));
  const es = () => FakeEventSource.open()[0];

  world.downloads = [
    dune,
    { ...arrival, stalled: false, id: "dl-9", titleName: "Interstellar" },
  ];
  es().emit("progress", {
    downloadId: "dl-9",
    titleId: "movie-2",
    state: "downloading",
    percent: 1,
    bytesDone: 1,
    bytesTotal: 100,
    bytesPerSecond: 0,
  });
  expect(await screen.findByText("Interstellar")).toBeTruthy();

  const asked = calls.length;
  world.downloads = [dune];
  world.history = [imported];
  es().emit("title", {
    titleId: "movie-2",
    badge: { state: "downloaded", label: "Downloaded" },
  });
  await waitFor(() => expect(screen.queryByText("Interstellar")).toBeNull());
  expect(await screen.findByText(/Imported House - S04E01/)).toBeTruthy();
  expect(calls.length).toBeGreaterThan(asked);
});

test("a reconnected stream refetches what it may have missed", async () => {
  const world: World = { downloads: [], history: [], titles: [] };
  setupApp(serve(world), "#/activity");
  await screen.findByText(/Nothing yet\. Downloads and searches/);
  await waitFor(() => expect(FakeEventSource.open().length).toBe(1));
  const es = FakeEventSource.open()[0];
  es.open();

  world.history = [imported];
  es.open();

  expect(await screen.findByText(/Imported House - S04E01/)).toBeTruthy();
});

const newest: HistoryEntry = {
  id: "h-new",
  at: local(18, 11, 59),
  kind: "searched",
  titleId: "movie-2",
  titleName: "Arrival",
  message: "Search now: skipping the backoff.",
  retryable: false,
};

// A server that holds `all` newest first and pages it by cursor, as the real one does.
function paged(world: World, all: () => HistoryEntry[], size: number) {
  const asked: string[] = [];
  const handler = serve(world, (url) => {
    if (url.pathname !== "/api/history") return undefined;
    asked.push(url.search);
    const rows = all();
    const cursor = url.searchParams.get("cursor");
    const from = cursor ? rows.findIndex((h) => h.id === cursor) + 1 : 0;
    const page = rows.slice(from, from + size);
    const more = from + size < rows.length;
    return json(
      more
        ? { history: page, nextCursor: page[page.length - 1].id }
        : { history: page },
    );
  });
  return { handler, asked };
}

test("a live refetch keeps the older pages already loaded, without repeating an entry", async () => {
  const world: World = { downloads: [], history: [], titles: [] };
  let rows = [failed, fake, imported];
  const { handler, asked } = paged(world, () => rows, 2);
  setupApp(handler, "#/activity");
  await screen.findByText(/no data for 1 minute/);
  fireEvent.click(screen.getByRole("button", { name: "Show more" }));
  await screen.findByText(/Imported House - S04E01/);
  await waitFor(() => expect(FakeEventSource.open().length).toBe(1));

  rows = [newest, failed, fake, imported];
  FakeEventSource.open()[0].emit("title", {
    titleId: "movie-2",
    badge: { state: "searching", label: "Searching" },
  });

  expect(
    await screen.findByText(/Search now: skipping the backoff/),
  ).toBeTruthy();
  const items = within(section("History")).getAllByRole("listitem");
  expect(items).toHaveLength(4);
  expect(screen.getByText(/Imported House - S04E01/)).toBeTruthy();
  expect(asked.at(-1)).toBe("?limit=100");
  expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
});

test("a live refetch that does not reach the older pages starts over instead of hiding what lies between", async () => {
  const world: World = { downloads: [], history: [], titles: [] };
  const more = ["a", "b", "c"].map(
    (id): HistoryEntry => ({
      ...newest,
      id: `h-${id}`,
      message: `Searched ${id}.`,
    }),
  );
  let rows = [failed, fake, imported];
  const { handler, asked } = paged(world, () => rows, 2);
  setupApp(handler, "#/activity");
  await screen.findByText(/no data for 1 minute/);
  fireEvent.click(screen.getByRole("button", { name: "Show more" }));
  await screen.findByText(/Imported House - S04E01/);
  await waitFor(() => expect(FakeEventSource.open().length).toBe(1));

  rows = [...more, failed, fake, imported];
  FakeEventSource.open()[0].emit("title", {
    titleId: "movie-2",
    badge: { state: "searching", label: "Searching" },
  });

  expect(await screen.findByText(/Searched a\./)).toBeTruthy();
  expect(within(section("History")).getAllByRole("listitem")).toHaveLength(2);
  expect(screen.queryByText(/Imported House - S04E01/)).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Show more" }));
  expect(await screen.findByText(/Searched c\./)).toBeTruthy();
  expect(asked.at(-1)).toBe("?limit=100&cursor=h-b");
});

function counted() {
  const asked = { downloads: 0, history: 0 };
  const world: World = { downloads: [], history: [], titles: [] };
  const handler = serve(world, (url) => {
    if (url.pathname === "/api/downloads") asked.downloads++;
    if (url.pathname === "/api/history") asked.history++;
    return undefined;
  });
  return { asked, handler };
}

const later = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("a burst of title events makes one refetch", async () => {
  const { asked, handler } = counted();
  setupApp(handler, "#/activity");
  await screen.findByText(/Nothing yet\. Downloads and searches/);
  await waitFor(() => expect(FakeEventSource.open().length).toBe(1));
  const before = asked.downloads;

  for (let i = 0; i < 5; i++)
    FakeEventSource.open()[0].emit("title", {
      titleId: `movie-${i}`,
      badge: { state: "searching", label: "Searching" },
    });
  await waitFor(() => expect(asked.downloads).toBe(before + 1));
  await later(500);

  expect(asked.downloads).toBe(before + 1);
});

test("leaving Activity cancels a refetch still waiting for its burst to end", async () => {
  const { asked, handler } = counted();
  setupApp(handler, "#/activity");
  await screen.findByText(/Nothing yet\. Downloads and searches/);
  await waitFor(() => expect(FakeEventSource.open().length).toBe(1));
  // The header reads the queue again on the way back, so Activity's own refetch is told apart by its history.
  const before = asked.history;

  FakeEventSource.open()[0].emit("title", {
    titleId: "movie-2",
    badge: { state: "searching", label: "Searching" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  await later(500);

  expect(asked.history).toBe(before);
});

const GB_SIZE = 1024 ** 3;
const ep = (n: number, over: Partial<Download> = {}): Download => ({
  id: `dl-${n}`,
  titleId: "series-1668",
  titleName: "Friends",
  episode: `s01e${String(n).padStart(2, "0")}`,
  releaseName: `Friends.S01E${String(n).padStart(2, "0")}.1080p`,
  state: "queued",
  percent: 0,
  bytesDone: 0,
  bytesTotal: Math.round(3.6 * GB_SIZE),
  stalled: false,
  bytesPerSecond: 0,
  ...over,
});
const runEp = (n: number, percent: number, over: Partial<Download> = {}) =>
  ep(n, {
    state: "downloading",
    percent,
    bytesDone: Math.round((3.6 * GB_SIZE * percent) / 100),
    bytesPerSecond: 48 * 1024 ** 2,
    ...over,
  });
const mov = (over: Partial<Download> = {}): Download => ({
  id: "dl-dune",
  titleId: "movie-693134",
  titleName: "Dune",
  releaseName: "Dune.2021.2160p",
  state: "downloading",
  percent: 43,
  bytesDone: 4 * GB_SIZE,
  bytesTotal: 9 * GB_SIZE,
  stalled: false,
  bytesPerSecond: 0,
  ...over,
});
const libT = (over: Partial<TitleSummary> = {}): TitleSummary => ({
  id: "movie-1",
  tmdbId: 1,
  kind: "movie",
  title: "",
  year: 2020,
  overview: "",
  posterPath: "",
  backdropPath: "",
  inLibrary: true,
  ...over,
});
const friendsCard = () =>
  screen
    .getByRole("heading", { level: 3, name: "Friends" })
    .closest("li") as HTMLElement;
const downloadCards = () =>
  [
    ...screen.getByRole("list", { name: "Downloads" }).children,
  ] as HTMLElement[];
const friendsRows = () =>
  within(screen.getByRole("list", { name: "Friends downloads" })).getAllByRole(
    "listitem",
  );
const epRow = (code: string) =>
  friendsRows().find((li) => within(li).queryByText(code)) as
    | HTMLElement
    | undefined;
const descriptionOf = (el: Element) =>
  (el.getAttribute("aria-describedby") ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .map((id) => document.getElementById(id)?.textContent ?? "")
    .join(" ");

test("a row with no speed shows no time left; a verifying or importing row offers no buttons", async () => {
  setupApp(
    serve({
      downloads: [
        runEp(1, 50, { bytesPerSecond: 0 }),
        ep(2, { state: "verifying", percent: 100 }),
        ep(3, { state: "importing", percent: 100 }),
        runEp(4, 5),
      ],
      history: [],
      titles: [],
    }),
    "#/activity",
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "4 episodes of Friends" }),
  );
  await screen.findByRole("list", { name: "Friends downloads" });
  expect(epRow("S01E01")?.textContent).toContain("1.8 of 3.6 GB");
  expect(epRow("S01E01")?.textContent).not.toMatch(/left|\/s/);
  expect(within(epRow("S01E02")!).queryAllByRole("button")).toHaveLength(0);
  expect(within(epRow("S01E03")!).queryAllByRole("button")).toHaveLength(0);
  expect(within(epRow("S01E04")!).getAllByRole("button")).toHaveLength(2);
});

test("a movie's buttons are named for it, and a group with one paused episode offers Pause all and Resume", async () => {
  setupApp(
    serve({
      downloads: [
        mov({}),
        runEp(1, 86),
        ep(3, { state: "paused", percent: 40 }),
        ep(4),
      ],
      history: [],
      titles: [],
    }),
    "#/activity",
  );
  await screen.findByRole("heading", { level: 3, name: "Friends" });
  expect(screen.getByRole("button", { name: "Pause Dune" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Cancel Dune" })).toBeTruthy();
  expect(
    screen.queryAllByRole("button", { name: /all downloads of Dune/ }),
  ).toHaveLength(0);
  const friends = friendsCard();
  expect(
    within(friends).getByRole("button", {
      name: "Pause all downloads of Friends",
    }),
  ).toBeTruthy();
  expect(
    within(friends).getByRole("button", {
      name: "Resume downloads of Friends",
    }),
  ).toBeTruthy();
});

test("with nothing downloading the switch stays while downloads are paused", async () => {
  setupApp(
    serve({ downloads: [], paused: true, history: [], titles: [] }),
    "#/activity",
  );
  expect(
    await screen.findByRole("button", { name: "Resume all downloads" }),
  ).toBeTruthy();
  expect(screen.getByText("Nothing is downloading.")).toBeTruthy();
});

test("a title waiting on its own episodes folds into its group, a title that only waits keeps one compact row, and queued-only waits as one row", async () => {
  setupApp(
    serve({
      downloads: [runEp(1, 50), ep(2)],
      history: [],
      titles: [
        libT({
          id: "series-1668",
          kind: "series",
          title: "Friends",
          searchingEpisodes: ["s02e01", "s02e02"],
          badge: { state: "wanted", label: "Wanted" },
        }),
        libT({
          id: "series-1408",
          kind: "series",
          title: "House",
          searchingEpisodes: ["s04e02"],
          badge: { state: "not_found", label: "Not found" },
        }),
      ],
    }),
    "#/activity",
  );
  await screen.findByRole("heading", { level: 3, name: "Friends" });
  expect(within(friendsCard()).getByText("S01E01 50% · 3 queued")).toBeTruthy();
  const queue = screen.getByRole("region", { name: "Up next" });
  expect(within(queue).getAllByRole("listitem")).toHaveLength(1);
  expect(within(queue).getByRole("link", { name: "House" })).toBeTruthy();
  expect(within(queue).getByText("Not found · S04E02")).toBeTruthy();
});

test("a title with only queued episodes waits as one compact row that can still be paused or cancelled", async () => {
  setupApp(
    serve({ downloads: [ep(1), ep(2)], history: [], titles: [] }),
    "#/activity",
  );
  const queue = await screen.findByRole("region", { name: "Up next" });
  expect(within(queue).getByText("2 queued")).toBeTruthy();
  expect(
    within(queue).getByRole("button", {
      name: "Pause all downloads of Friends",
    }),
  ).toBeTruthy();
  expect(
    within(queue).getByRole("button", {
      name: "Cancel all downloads of Friends",
    }),
  ).toBeTruthy();
  expect(screen.getByText("Nothing is downloading.")).toBeTruthy();
});

test("the summary counts paused downloads as paused, and with everything paused says so", async () => {
  const world: World = {
    downloads: [
      runEp(1, 86),
      runEp(2, 82),
      ep(3, { state: "paused", percent: 40 }),
      ep(4, { state: "paused", percent: 10 }),
      ep(5, { state: "paused" }),
      ep(6),
    ],
    history: [],
    titles: [],
  };
  setupApp(serve(world), "#/activity");
  expect(
    await screen.findByText("2 downloading · 3 paused · 1 queued"),
  ).toBeTruthy();
  expect(
    within(friendsCard()).getByText(
      "S01E01 86% · S01E02 82% · 3 paused · 1 queued",
    ),
  ).toBeTruthy();

  world.downloads = [
    runEp(1, 86, { state: "paused" }),
    ep(2, { state: "paused", percent: 10 }),
    ...Array.from({ length: 3 }, (_, i) => ep(i + 3)),
  ];
  world.paused = true;
  cleanup();
  window.location.hash = "";
  setupApp(serve(world), "#/activity");
  expect(await screen.findByText("Downloads paused · 3 queued")).toBeTruthy();
  expect(screen.queryByText(/downloading ·/)).toBeNull();
});

test("a title both downloading and searching shows once, and the summary counts what runs, waits and failed", async () => {
  setupApp(
    serve({
      downloads: [
        mov({ titleName: "Dune: Part Two" }),
        mov({
          id: "dl-2",
          titleId: "movie-329865",
          titleName: "Arrival",
          stalled: true,
        }),
        ep(1, { titleId: "series-1408", titleName: "House" }),
      ],
      history: [failed, fake, imported],
      titles: [
        libT({
          id: "movie-693134",
          title: "Dune: Part Two",
          badge: { state: "searching", label: "Searching" },
        }),
        libT({
          id: "movie-157336",
          title: "Heat",
          badge: { state: "searching", label: "Searching" },
        }),
      ],
    }),
    "#/activity",
  );
  expect(
    await screen.findByText("2 downloading · 2 queued · 1 failed"),
  ).toBeTruthy();
  const queue = screen.getByRole("region", { name: "Up next" });
  expect(within(queue).queryByText("Dune: Part Two")).toBeNull();
});

test("with nothing going on Activity says so in one sentence", async () => {
  setupApp(serve({ downloads: [], history: [], titles: [] }), "#/activity");
  expect(
    await screen.findByText(/Nothing yet\. Downloads and searches/),
  ).toBeTruthy();
});

test("a series waiting on episodes waits under Up next by name, and one with none waits for a release", async () => {
  setupApp(
    serve({
      downloads: [],
      history: [],
      titles: [
        libT({
          id: "series-1408",
          kind: "series",
          title: "House",
          searchingEpisodes: ["s04e02", "s04e03"],
          badge: { state: "partial_season", label: "Season 4" },
        }),
        libT({ id: "series-60622", kind: "series", title: "Fargo" }),
        libT({
          id: "series-226745",
          kind: "series",
          title: "Severance",
          badge: { state: "searching", label: "Searching" },
        }),
      ],
    }),
    "#/activity",
  );
  const queue = await screen.findByRole("region", { name: "Up next" });
  const house = await within(queue).findByRole("link", { name: /^House/ });
  expect(descriptionOf(house)).toMatch(/S04E02, S04E03/);
  expect(house.closest("[data-state]")?.getAttribute("data-state")).toBe(
    "wanted",
  );
  const severance = within(queue).getByRole("link", { name: /^Severance/ });
  expect(descriptionOf(severance)).toMatch(/Waiting for a release to appear\./);
  expect(within(queue).queryByRole("link", { name: /^Fargo/ })).toBeNull();
});

test("Show more reveals five history entries at a time", async () => {
  const history = Array.from({ length: 12 }, (_, i) => ({
    ...imported,
    id: `entry-${i}`,
  }));
  setupApp(
    serve({ downloads: [], history: [], titles: [] }, (url, init) =>
      url.pathname === "/api/history" && init.method === "GET"
        ? json({ history })
        : undefined,
    ),
    "#/activity",
  );
  const region = await screen.findByRole("region", { name: "History" });
  const rows = () => within(region).getAllByRole("listitem");
  expect(rows()).toHaveLength(5);
  fireEvent.click(within(region).getByRole("button", { name: "Show more" }));
  await waitFor(() => expect(rows()).toHaveLength(10));
  fireEvent.click(within(region).getByRole("button", { name: "Show more" }));
  await waitFor(() => expect(rows()).toHaveLength(12));
  expect(
    within(region).queryByRole("button", { name: "Show more" }),
  ).toBeNull();
});

test("older history comes a page at a time, offered only while there is more", async () => {
  const all = [failed, fake, imported];
  const asked: string[] = [];
  setupApp(
    serve({ downloads: [], history: [], titles: [] }, (url, init) => {
      if (url.pathname !== "/api/history" || init.method !== "GET")
        return undefined;
      asked.push(url.search);
      const cursor = url.searchParams.get("cursor");
      const from = cursor ? all.findIndex((h) => h.id === cursor) + 1 : 0;
      const rows = all.slice(from, from + 2);
      return json(
        from + 2 < all.length
          ? { history: rows, nextCursor: rows[rows.length - 1].id }
          : { history: rows },
      );
    }),
    "#/activity",
  );
  const history = await screen.findByRole("region", { name: "History" });
  expect(await within(history).findByText(/no data for 1 minute/)).toBeTruthy();
  expect(within(history).getAllByRole("listitem")).toHaveLength(2);
  fireEvent.click(screen.getByRole("button", { name: "Show more" }));
  expect(
    await within(history).findByText(/Imported House - S04E01/),
  ).toBeTruthy();
  expect(within(history).getAllByRole("listitem")).toHaveLength(3);
  expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  expect(asked).toEqual(["?limit=100", "?limit=100&cursor=h-fake"]);
});

test("a caching download says Fetching on TorBox with its own percent and bar, not Downloading", async () => {
  setupApp(
    serve({
      downloads: [
        mov({}),
        mov({
          id: "dl-5",
          titleId: "movie-335984",
          titleName: "Blade Runner 2049",
          state: "caching",
          percent: 42,
          bytesDone: 0,
          bytesTotal: 3 * GB_SIZE,
        }),
      ],
      history: [],
      titles: [],
    }),
    "#/activity",
  );
  await screen.findByRole("list", { name: "Downloads" });
  const cards = downloadCards();
  expect(cards).toHaveLength(2);
  expect(cards[1].getAttribute("data-state")).toBe("caching");
  expect(within(cards[1]).getByText("Fetching on TorBox")).toBeTruthy();
  expect(within(cards[1]).getByText("42%")).toBeTruthy();
  expect(within(cards[1]).queryByText("Downloading")).toBeNull();
  expect(
    within(cards[1])
      .getByRole("progressbar", {
        name: "Blade Runner 2049 progress",
      })
      .getAttribute("aria-valuenow"),
  ).toBe("42");
});

test("an empty board is quiet: its note is no alert and offers nothing to press", async () => {
  setupApp(serve({ downloads: [], history: [], titles: [] }), "#/activity");
  await waitFor(() =>
    expect(document.querySelector(".page-activity .state")).not.toBeNull(),
  );
  const empty = document.querySelector<HTMLElement>(".page-activity .state")!;
  expect(empty.textContent).toMatch(/^Nothing yet\. Downloads and searches/);
  expect(within(empty).queryByRole("alert")).toBeNull();
  expect(within(empty).queryByRole("button")).toBeNull();
});

test("nothing downloading and nothing in history are quiet notes, not alerts", async () => {
  const world: World = { downloads: [], history: [failed], titles: [] };
  setupApp(serve(world), "#/activity");
  expect(await screen.findByText("Nothing is downloading.")).toBeTruthy();
  expect(
    screen
      .queryAllByRole("alert")
      .filter((el) => el.textContent?.includes("Nothing is downloading.")),
  ).toHaveLength(0);

  world.downloads = [mov({})];
  world.history = [];
  cleanup();
  window.location.hash = "";
  setupApp(serve(world), "#/activity");
  expect(await screen.findByText("Nothing has happened yet.")).toBeTruthy();
  expect(
    screen
      .queryAllByRole("alert")
      .filter((el) => el.textContent?.includes("Nothing has happened yet.")),
  ).toHaveLength(0);
});

test("the page shows a skeleton of the board while it loads, then the board", async () => {
  const world: World = { downloads: [mov({})], history: [], titles: [] };
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  setupApp(
    serve(world, async (url, init) => {
      if (url.pathname === "/api/downloads" && init.method === "GET")
        await held;
      return undefined;
    }),
    "#/activity",
  );
  await screen.findByText("Loading activity");
  expect(document.querySelector(".page-activity .sk")).not.toBeNull();
  release();
  await screen.findByRole("list", { name: "Downloads" });
  expect(document.querySelectorAll(".page-activity .sk")).toHaveLength(0);
});

test("a resumed movie still waiting for a slot keeps its place in Downloading", async () => {
  const world: World = {
    downloads: [
      mov({ state: "paused", bytesPerSecond: 0 }),
      mov({
        id: "dl-arrival",
        titleId: "movie-329865",
        titleName: "Arrival",
        releaseName: "Arrival.2016.1080p",
        percent: 12,
      }),
    ],
    history: [],
    titles: [],
  };
  const queued = mov({ state: "queued", bytesPerSecond: 0 });
  setupApp(
    serve(world, (url, init) => {
      if (
        url.pathname === "/api/downloads/dl-dune/resume" &&
        init.method === "POST"
      ) {
        world.downloads[0] = queued;
        return json(queued);
      }
      return undefined;
    }),
    "#/activity",
  );
  await screen.findByRole("list", { name: "Downloads" });
  const names = () =>
    [...document.querySelectorAll('[aria-label="Downloads"] > li h3')].map(
      (e) => e.textContent,
    );
  expect(names()).toEqual(["Dune", "Arrival"]);
  fireEvent.click(screen.getByRole("button", { name: "Resume Dune" }));
  expect(
    await screen.findByRole("button", { name: "Pause Dune" }),
  ).toBeTruthy();
  expect(names()).toEqual(["Dune", "Arrival"]);
  expect(screen.queryByRole("region", { name: "Up next" })).toBeNull();
});
