// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Title } from "./api/types";
import { aboutOf, dune, house } from "./fixtures";
import { setupApp, titleApi } from "./testkit";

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
