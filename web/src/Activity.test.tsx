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
import { FakeEventSource, json, setupApp, findSaid } from "./testkit";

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
  extra?: (url: URL, init: Request) => Response | undefined,
) {
  return (url: URL, init: Request) => {
    const special = extra?.(url, init);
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

test("the page shows a skeleton of the board while it loads, then the board", async () => {
  let release: (r: Response) => void = () => {};
  const pending = new Promise<Response>((r) => (release = r));
  setupApp(
    (url, init) =>
      url.pathname === "/api/downloads"
        ? pending
        : serve({ downloads: [dune], history: [imported], titles: [] })(
            url,
            init,
          ),
    "#/activity",
  );

  expect((await findSaid("status")).textContent).toBe("Loading activity");
  expect(document.querySelectorAll(".sk").length).toBeGreaterThan(0);

  release(json({ downloads: [dune], paused: false }));
  await screen.findByRole("region", { name: "Downloading" });
  expect(document.querySelectorAll(".sk")).toHaveLength(0);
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
  fireEvent.click(screen.getByRole("button", { name: /older/i }));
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
  expect(screen.queryByRole("button", { name: /older/i })).toBeNull();
});

test("a live refetch that does not reach the older pages starts over instead of hiding what lies between", async () => {
  const world: World = { downloads: [], history: [], titles: [] };
  const more = ["a", "b", "c"].map((id): HistoryEntry => ({
    ...newest,
    id: `h-${id}`,
    message: `Searched ${id}.`,
  }));
  let rows = [failed, fake, imported];
  const { handler, asked } = paged(world, () => rows, 2);
  setupApp(handler, "#/activity");
  await screen.findByText(/no data for 1 minute/);
  fireEvent.click(screen.getByRole("button", { name: /older/i }));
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

  fireEvent.click(screen.getByRole("button", { name: /older/i }));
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
