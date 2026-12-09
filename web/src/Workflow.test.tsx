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
import type { Download, ProgressEvent, Title } from "./api/types";
import { aboutOf, dune, house } from "./fixtures";
import {
  FakeEventSource,
  json,
  setupApp,
  showDetails,
  titleApi,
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

const open = async (title: Title) => {
  setupApp(titleApi(title, undefined, aboutOf()), `#/title/${title.id}`);
  await screen.findByRole("heading", { name: title.title, level: 1 });
};

const flow = () => screen.getByRole("region", { name: /^Progress of / });
const steps = () =>
  within(within(flow()).getByRole("list", { name: "Steps" })).getAllByRole(
    "listitem",
  );

const onDisk = dune({
  badge: { state: "downloaded", label: "Downloaded" },
  file: {
    name: "Dune.mkv",
    sizeBytes: 9 * 1024 ** 3,
    release: "Dune.2021.1080p.BluRay-GRP",
  },
});

const wanted = dune({
  badge: { state: "wanted", label: "Wanted" },
  nextSearchAt: "2026-11-18T14:00:00Z",
  history: [],
});

test("a title still waiting names every step, says when it searches next, and has nothing behind it to explain", async () => {
  await open(wanted);
  expect(
    steps().map((li) => li.querySelector(".wkf-label")!.textContent),
  ).toEqual([
    "Search, next",
    "Release, not yet",
    "Download, not yet",
    "Library, not yet",
  ]);
  expect(within(flow()).queryAllByRole("button", { name: / · / })).toEqual([]);
  expect(
    within(flow()).getByText("Next search in 2h", { selector: ".wkf-head" }),
  ).toBeTruthy();
});

test("each step behind a title is a button named for what happened there, and a tap opens its tip", async () => {
  await open(onDisk);
  const dots = within(flow()).getAllByRole("button", { name: / · / });
  expect(dots.map((d) => d.textContent)).toEqual([
    "Search, done · found a release",
    "Release, done · Dune.2021.1080p.BluRay-GRP",
    "Download, done · 9 GB",
    "Library, done · in the library",
  ]);

  const pill = () => document.querySelector(".tip")?.textContent ?? null;
  fireEvent.click(dots[1]);
  expect(pill()).toBe("Release · Dune.2021.1080p.BluRay-GRP");
  fireEvent.keyDown(dots[1], { key: "Escape" });
  expect(pill()).toBeNull();
  fireEvent.click(dots[1]);
  fireEvent.blur(dots[1]);
  expect(pill()).toBeNull();
});

test("a title in the library keeps its file behind Details and offers another release as an icon", async () => {
  await open(onDisk);
  expect(
    within(flow()).getByText("In the library", { selector: ".wkf-head" }),
  ).toBeTruthy();
  expect(
    within(flow()).queryByRole("button", { name: "Choose another release" }),
  ).toBeNull();

  const more = within(flow()).getByRole("button", { name: "Show details" });
  expect(more.getAttribute("aria-expanded")).toBe("false");
  expect(
    within(flow()).queryByRole("group", { name: "File on disk" }),
  ).toBeNull();

  fireEvent.click(more);
  expect(more.getAttribute("aria-expanded")).toBe("true");
  expect(more.getAttribute("aria-label")).toBe("Hide details");
  const disk = within(flow()).getByRole("group", { name: "File on disk" });
  const panel = document.getElementById(more.getAttribute("aria-controls")!)!;
  expect(panel).toBe(disk.parentElement);
  expect(within(disk).getByText("Dune.mkv")).toBeTruthy();
  const choose = within(panel).getByRole("button", {
    name: "Choose another release",
  });
  expect(choose.querySelector("svg")).toBeTruthy();
});

test("a series shows the active episode's line under its code and name, with no count line", async () => {
  await open(house());
  expect(flow().getAttribute("aria-label")).toBe(
    "Progress of S04E03 You Don't Want to Know",
  );
  expect(flow().querySelector(".wkf-for")!.textContent).toBe(
    "S04E03You Don't Want to Know",
  );
  expect(within(flow()).queryByText(/aired/)).toBeNull();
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
  await showDetails();
  await within(flow()).findByText(download.releaseName, {
    selector: ".wkf-name",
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

const head = (text: string) =>
  within(flow()).findByText(text, { selector: ".wkf-head" });

const barAt = (name = "Downloading") =>
  within(flow())
    .getByRole("progressbar", { name })
    .getAttribute("aria-valuenow");

const figures = () => flow().querySelector(".wkf-num")!.textContent;

test("a movie's percent and bar follow progress events", async () => {
  await watch(inFlight, fetching());

  progress();

  await head("Downloading · 61%");
  expect(barAt()).toBe("61");
});

test("bytes, speed and time left follow progress events without reading the queue again", async () => {
  const { reads } = await watch(inFlight, fetching());
  const before = reads();

  progress({ percent: 50, bytesDone: 5 * GB });
  progress();

  expect(figures()).toBe("6 GB of 10 GB · 2 MB/s · 34 min left");
  expect(reads()).toBe(before);
});

test("progress of another title or download leaves this one alone", async () => {
  await watch(inFlight, fetching());

  progress({ titleId: "movie-9", downloadId: "d9" });

  expect(barAt()).toBe("40");
  expect(figures()).toContain("4 GB of 10 GB");
});

test("a series episode's row and bar follow its progress events", async () => {
  await watch(
    house(),
    fetching({
      titleId: "series-2",
      episode: "s04e03",
      releaseName: "House.S04E03-GRP",
    }),
  );

  progress({ titleId: "series-2", episode: "s04e03" });

  await head("Downloading · 61%");
  expect(barAt()).toBe("61");
  expect(figures()).toContain("6 GB of 10 GB");
  expect(screen.getByText("Downloading 61%")).toBeTruthy();
});

test("a pause and a resume made elsewhere show without a reload", async () => {
  const { now } = await watch(inFlight, fetching());

  now.download = fetching({ state: "paused", bytesPerSecond: 0 });
  progress({ state: "paused", percent: 40, bytesPerSecond: 0 });

  await head("Paused · 40%");
  expect(screen.getByRole("button", { name: "Resume" })).toBeTruthy();

  now.download = fetching();
  progress();

  await head("Downloading · 61%");
  expect(await screen.findByRole("button", { name: "Pause" })).toBeTruthy();
});

test("checking and importing show as soon as the event says so", async () => {
  await watch(inFlight, fetching());

  progress({ state: "verifying", percent: 100, bytesPerSecond: 0 });
  await head("Checking the file");

  progress({ state: "importing", percent: 100, bytesPerSecond: 0 });
  await head("Moving it into the library");
});

test("a stall and then the finished file show when the title changes", async () => {
  const { now } = await watch(inFlight, fetching());

  now.title = dune({ badge: { state: "stalled", label: "Stalled" } });
  now.download = fetching({ stalled: true, bytesPerSecond: 0 });
  emit("title", { titleId: "movie-1" });
  await head("Stalled");

  now.title = onDisk;
  emit("title", { titleId: "movie-1" });
  await head("In the library");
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

  await head("Downloading · 80%");
  expect(barAt()).toBe("80");
  expect(figures()).toContain("8 GB of 10 GB");
});

test("a download that replaced the one on screen is read once and named", async () => {
  const { now, reads } = await watch(inFlight, fetching());
  const before = reads();

  now.download = fetching({ id: "d2", releaseName: "Dune.2021.720p.WEB-NEW" });
  progress({ downloadId: "d2" });

  await within(flow()).findByText("Dune.2021.720p.WEB-NEW", {
    selector: ".wkf-name",
  });
  expect(reads()).toBe(before + 1);
});
