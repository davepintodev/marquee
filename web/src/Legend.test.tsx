// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { App } from "./App";
import { createApi } from "./api/client";
import type { Health, TitleSummary, Wall } from "./api/types";
import { LEGEND } from "./legend";

const BASE = "http://marquee.test";

const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

const dune: TitleSummary = {
  id: "movie-1",
  tmdbId: 1,
  kind: "movie",
  title: "Dune",
  year: 2021,
  overview: "",
  posterPath: "/api/images/poster/movie-1",
  backdropPath: "/api/images/backdrop/movie-1",
  inLibrary: true,
  badge: { state: "wanted", label: "Wanted" },
};
const wall: Wall = { items: [{ source: "library", title: dune }] };

const health = (torbox: boolean): Health => ({
  status: "ok",
  dryRun: false,
  checks: [
    { id: "tmdb", name: "TMDB", status: "ok", message: "Key accepted." },
    ...(torbox
      ? [
          {
            id: "torbox" as const,
            name: "TorBox",
            status: "ok" as const,
            message: "Key accepted.",
          },
        ]
      : []),
  ],
  libraryTotals: {
    movies: { monitored: 1, onDisk: 0, total: 1 },
    episodes: { monitored: 0, onDisk: 0, total: 0 },
  },
  libraryProblems: [],
});

function open(torbox: boolean) {
  window.location.hash = "#/grid";
  const fetchStub = vi.fn(async (input: Request) => {
    const url = new URL(input.url);
    if (url.pathname === "/api/wall") return json(wall);
    if (url.pathname === "/api/health") return json(health(torbox));
    return json({ error: "nope" });
  });
  render(
    <App
      api={createApi({
        baseUrl: BASE,
        fetch: fetchStub as unknown as typeof fetch,
      })}
    />,
  );
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const legend = async () =>
  within(
    await screen.findByRole("group", { name: "What the bar colours mean" }),
  );
const names = async () =>
  (await legend())
    .getAllByRole("button")
    .map((b) => b.getAttribute("aria-label"));

test("the legend sits on the tab row after the tabs, one square per bar colour", async () => {
  open(true);
  const group = await screen.findByRole("group", {
    name: "What the bar colours mean",
  });
  const tabs = screen.getByRole("group", { name: /filter the library/i });
  expect(tabs.parentElement).toBe(group.parentElement);
  expect(
    tabs.compareDocumentPosition(group) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  await waitFor(async () =>
    expect(await names()).toEqual([
      "Wanted",
      "Downloading or Searching",
      "Caching",
      "Stalled, Not found or Season partly missing",
      "Missing",
    ]),
  );
});

test("every square wears the data-state its tile bar wears, so the CSS draws it with the same tokens", async () => {
  open(true);
  await waitFor(async () =>
    expect((await legend()).getAllByRole("button")).toHaveLength(5),
  );
  const states = (await legend())
    .getAllByRole("button")
    .map((b) => b.querySelector<HTMLElement>(".swatch")?.dataset.state);
  expect(states).toEqual([
    "wanted",
    "downloading",
    "caching",
    "stalled",
    "missing",
  ]);
});

test("without TorBox there is no Caching square", async () => {
  open(false);
  await screen.findByRole("group", { name: "What the bar colours mean" });
  await new Promise((r) => setTimeout(r, 20));
  expect(await names()).toEqual([
    "Wanted",
    "Downloading or Searching",
    "Stalled, Not found or Season partly missing",
    "Missing",
  ]);
});

test("each square is announced with its name and described by its explanation", async () => {
  open(true);
  await waitFor(async () =>
    expect((await legend()).getAllByRole("button")).toHaveLength(5),
  );
  for (const b of (await legend()).getAllByRole("button")) {
    const entry = LEGEND.find((e) => e.name === b.getAttribute("aria-label"))!;
    const description = document.getElementById(
      b.getAttribute("aria-describedby")!,
    )!;
    expect(description.textContent).toBe(entry.says);
    expect(description.closest("[role=tooltip]")).not.toBeNull();
  }
});

const tip = () =>
  document.querySelector<HTMLElement>("[role=tooltip]:not([hidden])");

test("hovering a square shows its tooltip after a rest and leaving hides it", async () => {
  open(true);
  await waitFor(async () =>
    expect((await legend()).getAllByRole("button")).toHaveLength(5),
  );
  const wanted = (await legend()).getByRole("button", { name: "Wanted" });
  expect(tip()).toBeNull();
  fireEvent.pointerEnter(wanted, { pointerType: "mouse" });
  await waitFor(() => expect(tip()?.textContent).toContain(LEGEND[0].says));
  fireEvent.pointerLeave(wanted, { pointerType: "mouse" });
  await waitFor(() => expect(tip()).toBeNull());
});

test("keyboard focus shows the tooltip, blur and Esc hide it, and Esc does not leave the grid", async () => {
  open(true);
  await waitFor(async () =>
    expect((await legend()).getAllByRole("button")).toHaveLength(5),
  );
  const missing = (await legend()).getByRole("button", { name: "Missing" });
  fireEvent.keyDown(document.body, { key: "Tab" });
  act(() => missing.focus());
  expect(tip()?.textContent).toContain("Missing");
  fireEvent.keyDown(missing, { key: "Escape" });
  expect(tip()).toBeNull();
  expect(window.location.hash).toBe("#/grid");
  fireEvent.keyDown(document.body, { key: "Tab" });
  act(() => missing.blur());
  act(() => missing.focus());
  expect(tip()).not.toBeNull();
  act(() => missing.blur());
  expect(tip()).toBeNull();
});

test("a tap shows the tooltip, a second square replaces it, and a tap elsewhere closes it", async () => {
  open(true);
  await waitFor(async () =>
    expect((await legend()).getAllByRole("button")).toHaveLength(5),
  );
  const squares = (await legend()).getAllByRole("button");
  const tap = (el: HTMLElement) => {
    fireEvent.pointerDown(el, { pointerType: "touch" });
    fireEvent.pointerUp(el, { pointerType: "touch" });
    fireEvent.click(el);
  };
  tap(squares[0]);
  expect(tip()?.textContent).toContain(LEGEND[0].says);
  tap(squares[1]);
  expect(
    document.querySelectorAll("[role=tooltip]:not([hidden])"),
  ).toHaveLength(1);
  expect(tip()?.textContent).toContain("Downloading");
  fireEvent.pointerDown(document.body);
  expect(tip()).toBeNull();
});
