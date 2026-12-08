// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Download, DownloadState } from "./api/types";
import { FakeEventSource, json, setupApp } from "./testkit";

const download = (id: string, state: DownloadState): Download => ({
  id,
  titleId: "movie-1",
  titleName: "A movie",
  releaseName: "A.Movie.1080p",
  state,
  percent: 40,
  bytesDone: 4,
  bytesTotal: 10,
  stalled: false,
  bytesPerSecond: 1,
});

function serve(queue: () => Download[] = () => []) {
  return (url: URL) => {
    if (url.pathname === "/api/wall") return json({ items: [] });
    if (url.pathname === "/api/search") return json({ results: [] });
    if (url.pathname === "/api/downloads")
      return json({ downloads: queue(), paused: false });
    return json({ error: "nope" }, 404);
  };
}

const link = (name: string) => screen.getByRole("link", { name });
const pill = () =>
  document.querySelector(".tip:not([hidden])")?.textContent ?? null;
const hover = async (el: Element) => {
  fireEvent.pointerEnter(el, { pointerType: "mouse" });
  await waitFor(() => expect(pill()).not.toBeNull());
  return pill();
};
const badge = () => link("Activity").querySelector("b");

beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => {}));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.location.hash = "";
});

test("Activity, Health and Settings are icon links named by their page, each with a tip", async () => {
  setupApp(serve(), "#/grid");
  await screen.findByRole("searchbox");

  for (const name of ["Activity", "Health", "Settings"]) {
    const a = link(name);
    expect(a.textContent).toBe("");
    expect(a.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    expect(a.getAttribute("href")).toBe(`#/${name.toLowerCase()}`);
    expect(a.getAttribute("aria-current")).toBeNull();
    expect(await hover(a)).toBe(name);
    fireEvent.pointerLeave(a, { pointerType: "mouse" });
    await waitFor(() => expect(pill()).toBeNull());
  }
});

test.each(["Activity", "Health", "Settings"])(
  "on the %s route only its icon is marked current",
  async (name) => {
    setupApp(serve(), `#/${name.toLowerCase()}`);
    await screen.findByRole("heading", { level: 1, name });

    const current = [...document.querySelectorAll(".nav a")].filter(
      (a) => a.getAttribute("aria-current") === "page",
    );
    expect(current.map((a) => a.getAttribute("aria-label"))).toEqual([name]);
  },
);

test("while something downloads the Activity icon counts what is moving and its tip says so", async () => {
  setupApp(
    serve(() => [
      download("a", "downloading"),
      download("b", "caching"),
      download("c", "queued"),
      download("d", "paused"),
    ]),
    "#/grid",
  );

  await waitFor(() => expect(badge()?.textContent).toBe("2"));
  expect(badge()?.getAttribute("aria-hidden")).toBe("true");
  expect(await hover(link("Activity"))).toBe("Activity · 2 downloading");
  const described = link("Activity").getAttribute("aria-describedby")!;
  expect(document.getElementById(described)?.textContent).toBe("2 downloading");
});

test("with nothing moving there is no badge and the tip is the page's name", async () => {
  const { calls } = setupApp(
    serve(() => [download("c", "queued")]),
    "#/grid",
  );
  await waitFor(() =>
    expect(calls.some((u) => u.pathname === "/api/downloads")).toBe(true),
  );
  await new Promise((r) => setTimeout(r, 20));

  expect(badge()).toBeNull();
  expect(await hover(link("Activity"))).toBe("Activity");
});

test("the badge follows the live stream, and progress alone does not read the queue again", async () => {
  let queue = [download("a", "downloading")];
  const { calls } = setupApp(
    serve(() => queue),
    "#/grid",
  );
  const reads = () =>
    calls.filter((u) => u.pathname === "/api/downloads").length;
  await waitFor(() => expect(badge()?.textContent).toBe("1"));

  const [stream] = FakeEventSource.open();
  act(() =>
    stream.emit("progress", {
      downloadId: "a",
      titleId: "movie-1",
      state: "downloading",
      percent: 60,
      bytesDone: 6,
      bytesTotal: 10,
      bytesPerSecond: 1,
    }),
  );
  await new Promise((r) => setTimeout(r, 700));
  expect(reads()).toBe(1);

  queue = [];
  act(() => stream.emit("title", { titleId: "movie-1", badge: null }));
  await waitFor(() => expect(badge()).toBeNull(), { timeout: 2000 });
});

test("the empty search field asks for a title or year, and the clear button has the shared tip", async () => {
  setupApp(serve(), "#/grid");
  const field = await screen.findByRole("searchbox");
  expect(field.getAttribute("placeholder")).toBe("Title or year");

  fireEvent.change(field, { target: { value: "dune" } });
  const clear = screen.getByRole("button", { name: "Clear search" });
  expect(clear.getAttribute("title")).toBeNull();
  expect(await hover(clear)).toBe("Clear search");
});

test("the home link is named and carries both the wordmark and the Q mark", async () => {
  setupApp(serve(), "#/grid");
  await screen.findByRole("searchbox");

  const home = link("marquee, home");
  expect(home.getAttribute("href")).toBe("#/");
  expect(home.querySelector(".mark-word")).not.toBeNull();
  expect(home.querySelector(".mark-q")).not.toBeNull();
});
