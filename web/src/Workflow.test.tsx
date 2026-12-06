// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Title } from "./api/types";
import { aboutOf, dune, house } from "./fixtures";
import type { Layout, SeriesMode } from "./look";
import { setupApp, titleApi } from "./testkit";

const look = vi.hoisted(() => ({
  layout: "timeline" as Layout,
  series: "summary" as SeriesMode,
}));

vi.mock("./look", async (actual) => ({
  ...(await actual<typeof import("./look")>()),
  useFlowLayout: () => look.layout,
  useSeriesMode: () => look.series,
}));

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-18T12:00:00Z") });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  window.location.hash = "";
  look.layout = "timeline";
  look.series = "summary";
});

const open = async (title: Title) => {
  setupApp(titleApi(title, undefined, aboutOf()), `#/title/${title.id}`);
  await screen.findByRole("heading", { name: title.title, level: 1 });
};

const flow = () => screen.getByRole("region", { name: /^Progress of / });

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

describe.each(["timeline", "card", "tiles", "inline"] as const)(
  "layout %s",
  (layout) => {
    beforeEach(() => {
      look.layout = layout;
    });

    test("names every step and where the title is", async () => {
      await open(wanted);
      const steps = within(flow()).getByRole("list", { name: "Steps" });
      expect(
        within(steps)
          .getAllByRole("listitem")
          .map((li) => li.querySelector(".wkf-label")!.textContent),
      ).toEqual([
        "Search, next",
        "Release, not yet",
        "Download, not yet",
        "Library, not yet",
      ]);
      expect(
        within(flow()).getByText("Next search in 2h", {
          selector: ".wkf-head",
        }),
      ).toBeTruthy();
    });

    test("a title in the library shows its file and the release once, and offers another release as an icon", async () => {
      await open(onDisk);
      if (layout === "inline")
        fireEvent.click(
          within(flow()).getByRole("button", { name: "Show details" }),
        );
      const disk = within(flow()).getByRole("group", { name: "File on disk" });
      expect(within(disk).getByText("Dune.mkv")).toBeTruthy();
      expect(
        within(flow()).getAllByText("Dune.2021.1080p.BluRay-GRP"),
      ).toHaveLength(1);
      const choose = within(flow()).getByRole("button", {
        name: "Choose another release",
      });
      expect(choose.querySelector("svg")).toBeTruthy();
    });
  },
);

test("the inline layout keeps the details behind a disclosure that says whether it is open", async () => {
  look.layout = "inline";
  await open(onDisk);
  const more = within(flow()).getByRole("button", { name: "Show details" });
  expect(more.getAttribute("aria-expanded")).toBe("false");
  expect(
    within(flow()).queryByRole("group", { name: "File on disk" }),
  ).toBeNull();

  fireEvent.click(more);
  expect(more.getAttribute("aria-expanded")).toBe("true");
  expect(more.getAttribute("aria-label") ?? more.textContent).toContain(
    "Hide details",
  );
  expect(
    document.getElementById(more.getAttribute("aria-controls")!),
  ).toBeTruthy();
});

test("series summary: counts for the whole series above the active episode's track", async () => {
  await open(house());
  expect(flow().getAttribute("aria-label")).toBe(
    "Progress of S04E03 You Don't Want to Know",
  );
  expect(within(flow()).getByText(/aired in the library/)).toBeTruthy();
});

test("series in rows: no block above the episodes, a small track on rows still being worked on, the workflow in the opened row", async () => {
  look.series = "rows";
  await open(house());
  expect(screen.queryByRole("region", { name: /^Progress of / })).toBeNull();
  const rows = within(
    screen.getByRole("list", { name: /episodes$/ }),
  ).getAllByRole("listitem");
  const tracked = rows.filter((r) => r.querySelector(".wkf-row-track"));
  expect(tracked.length).toBeGreaterThan(0);
  expect(rows[0].querySelector(".wkf-row-track")).toBeNull();

  fireEvent.click(within(rows[2]).getByRole("button", { name: /^S04E03 / }));
  expect(
    await screen.findByRole("group", {
      name: "Progress of S04E03 You Don't Want to Know",
    }),
  ).toBeTruthy();
});
