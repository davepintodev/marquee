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
import type { Badge, TitleSummary } from "./api/types";
import { FakeEventSource, json, setupApp } from "./testkit";

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.location.hash = "";
});

const owned = (
  tmdbId: number,
  kind: "movie" | "series",
  title: string,
  state: Badge["state"],
): TitleSummary => ({
  id: `${kind}-${tmdbId}`,
  tmdbId,
  kind,
  title,
  year: 2022,
  overview: "",
  posterPath: "",
  backdropPath: "",
  inLibrary: true,
  badge: { state, label: state },
});

// Queued and Stuck carry the badges the old filter counted as downloading.
const titles = [
  owned(1, "movie", "Moving", "downloading"),
  owned(2, "series", "Alsomoving", "downloading"),
  owned(3, "movie", "Queued", "downloading"),
  owned(4, "movie", "Stuck", "stalled"),
  owned(5, "series", "Looking", "searching"),
  owned(6, "movie", "Dropped", "missing"),
  owned(7, "series", "Gappy", "partial_season"),
];

const download = (titleId: string, state: string, stalled = false) => ({
  id: `d-${titleId}`,
  titleId,
  titleName: titleId,
  releaseName: titleId,
  state,
  percent: 10,
  bytesDone: 1,
  bytesTotal: 10,
  stalled,
  bytesPerSecond: 0,
});

const serve = (url: URL) => {
  if (url.pathname === "/api/wall")
    return json({
      items: titles.map((title) => ({ source: "library", title })),
    });
  if (url.pathname === "/api/downloads")
    return json({
      paused: false,
      downloads: [
        download("movie-1", "downloading"),
        download("series-2", "downloading"),
        download("movie-3", "queued"),
        download("movie-4", "downloading", true),
      ],
    });
  return json({ error: "nope" }, 404);
};

const filters = () =>
  within(screen.getByRole("group", { name: "Filter the library" }));
const chip = (name: RegExp) => filters().getByRole("button", { name });
const control = () => filters().getByRole("combobox", { name: /^State: / });
const open = () => {
  fireEvent.click(control());
  return within(screen.getByRole("listbox", { name: "State" }));
};
const rows = () =>
  open()
    .getAllByRole("option")
    .map((o) => [...o.querySelectorAll(".state-row > span")])
    .map((spans) =>
      spans
        .map((s) => s.textContent)
        .filter(Boolean)
        .join(" "),
    );
const choose = (word: string) =>
  fireEvent.click(
    open().getByRole("option", { name: new RegExp(`^${word}, \\d+$`) }),
  );
const kindNames = () =>
  filters()
    .getAllByRole("button")
    .map((b) => b.getAttribute("aria-label"));
const shown = () =>
  within(screen.getByRole("list", { name: "Library titles" }))
    .getAllByRole("button")
    .map((b) => b.getAttribute("aria-label")!.split(" (")[0]);
// Until the downloads are read, no title counts as downloading.
const ready = async () => {
  await screen.findByRole("group", { name: "Filter the library" });
  fireEvent.click(control());
  await screen.findByRole(
    "option",
    { name: "Downloading, 2" },
    { timeout: 3000 },
  );
  fireEvent.click(control());
};

test("Movies and Series come first, then the state filter with its five states after All", async () => {
  setupApp(serve, "#/grid");
  await ready();

  expect(screen.getByRole("button", { name: "Library 7" })).toBeTruthy();
  const group = screen.getByRole("group", { name: "Filter the library" });
  expect(
    [...group.querySelectorAll("button")].map((b) =>
      b.getAttribute("aria-label")!,
    ),
  ).toEqual(["Movies, 4", "Series, 3", "State: All, 7"]);
  expect(control().textContent).toBe("All, 7");
  expect(rows()).toEqual([
    "All 7",
    "Downloaded 0",
    "Downloading 2",
    "Wanted 2",
    "Needs attention 2",
    "Not monitored 1",
  ]);
});

test("Wanted holds the queued and searching titles, Needs attention the stalled and incomplete", async () => {
  setupApp(serve, "#/grid");
  await ready();

  choose("Wanted");
  expect(shown()).toEqual(["Queued", "Looking"]);
  choose("Needs attention");
  expect(shown()).toEqual(["Stuck", "Gappy"]);
});

test("Downloading shows only the titles whose bytes are arriving, and All shows all", async () => {
  setupApp(serve, "#/grid");
  await ready();

  choose("Downloading");
  expect(shown()).toEqual(["Moving", "Alsomoving"]);
  expect(control().textContent).toBe("2Downloading, 2");
  expect(control().getAttribute("aria-label")).toBe("State: Downloading, 2");
  choose("All");
  expect(shown()).toHaveLength(7);
});

test("a state and a kind narrow together, each counting what it would show", async () => {
  setupApp(serve, "#/grid");
  await ready();

  fireEvent.click(chip(/^series/i));
  expect(rows()).toContain("Not monitored 0");
  fireEvent.keyDown(control(), { key: "Escape" });
  choose("Downloading");
  expect(shown()).toEqual(["Alsomoving"]);
  expect(kindNames()).toEqual(["Movies, 1", "Series, 1"]);
  choose("Not monitored");
  expect(screen.getByText("No “Not monitored” series.")).toBeTruthy();
});

test("the keyboard opens the filter, picks a state, and Esc closes it keeping focus", async () => {
  setupApp(serve, "#/grid");
  await ready();
  control().focus();

  fireEvent.keyDown(control(), { key: "ArrowDown" });
  fireEvent.keyDown(control(), { key: "Escape" });
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(document.activeElement).toBe(control());
  expect(window.location.hash).toBe("#/grid");

  fireEvent.keyDown(control(), { key: "ArrowDown" });
  fireEvent.keyDown(control(), { key: "End" });
  fireEvent.keyDown(control(), { key: "Enter" });
  expect(shown()).toEqual(["Dropped"]);
});

test("a reload keeps the chosen state and kind", async () => {
  setupApp(serve, "#/grid");
  await ready();
  choose("Downloading");
  fireEvent.click(chip(/^movies/i));
  cleanup();

  setupApp(serve, "#/grid");
  await screen.findByRole("list", { name: "Library titles" });

  await waitFor(() => expect(shown()).toEqual(["Moving"]));
  expect(control().textContent).toBe("1Downloading, 1");
  expect(chip(/^movies/i).getAttribute("aria-pressed")).toBe("true");
});

test("each option is named by its word and count, set apart", async () => {
  setupApp(serve, "#/grid");
  await ready();

  const list = open();
  for (const [word, n] of [
    ["All", 7],
    ["Downloading", 2],
    ["Needs attention", 2],
  ] as const)
    expect(list.getByRole("option", { name: `${word}, ${n}` })).toBeTruthy();
});

test.each([
  ["wanted", ["Moving", "Alsomoving", "Queued", "Looking"]],
  ["downloading", []],
])(
  "a failed downloads read still shows the grid filtered by %s",
  async (state, names) => {
    sessionStorage.setItem("marquee.library.state", state);
    setupApp(
      (url) =>
        url.pathname === "/api/downloads"
          ? json({ error: "boom" }, 500)
          : serve(url),
      "#/grid",
    );

    if (names.length === 0)
      expect(
        await screen.findByText("Nothing is downloading right now."),
      ).toBeTruthy();
    else {
      await screen.findByRole("list", { name: "Library titles" });
      expect(shown()).toEqual(names);
    }
  },
);

test("a stalled download whose bytes resume moves to Downloading", async () => {
  let stalled = true;
  setupApp(
    (url) =>
      url.pathname === "/api/downloads"
        ? json({
            paused: false,
            downloads: [download("movie-3", "downloading", stalled)],
          })
        : serve(url),
    "#/grid",
  );
  await screen.findByRole("list", { name: "Library titles" });
  // Four wanted only once the queue has been read.
  fireEvent.click(control());
  await screen.findByRole("option", { name: "Wanted, 4" });
  expect(screen.getByRole("option", { name: "Downloading, 0" })).toBeTruthy();
  fireEvent.click(control());

  stalled = false;
  act(() =>
    FakeEventSource.open()[0].emit("progress", {
      downloadId: "d-movie-3",
      titleId: "movie-3",
      state: "downloading",
      percent: 20,
      bytesDone: 2,
      bytesTotal: 10,
      bytesPerSecond: 1,
    }),
  );

  fireEvent.click(control());
  await screen.findByRole(
    "option",
    { name: "Downloading, 1" },
    { timeout: 3000 },
  );
});

test.each(["popstate", "hashchange"])(
  "the open menu closes on %s, as when the browser goes back",
  async (type) => {
    setupApp(serve, "#/grid");
    await ready();
    open();

    act(() => void window.dispatchEvent(new Event(type)));

    expect(screen.queryByRole("listbox")).toBeNull();
    expect(control().getAttribute("aria-expanded")).toBe("false");
  },
);
