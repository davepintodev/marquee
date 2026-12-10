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

