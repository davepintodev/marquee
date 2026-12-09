// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { SubtitleFile, Title } from "./api/types";
import { aboutOf, dune, house } from "./fixtures";
import { json, setupApp, titleApi, querySaid } from "./testkit";

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-30T12:00:00Z") });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  window.location.hash = "";
});

const open = async (title: Title, files: SubtitleFile[] | Response) => {
  const world = setupApp(
    titleApi(
      title,
      (url) =>
        url.pathname === `/api/titles/${title.id}/subtitles`
          ? files instanceof Response
            ? files
            : json({ files })
          : undefined,
      aboutOf(),
    ),
    `#/title/${title.id}`,
  );
  await screen.findByRole("heading", { name: title.title, level: 1 });
  return world;
};
const episodeList = () =>
  within(screen.getByRole("region", { name: "Episodes" }))
    .getAllByRole("listitem")
    .filter((li) => li.hasAttribute("data-slot"));
const badge = (row: HTMLElement) => row.querySelector<HTMLElement>(".fr-subs");
const said = (row: HTMLElement) => badge(row)!.getAttribute("aria-label");

// House's season 4 has episodes s04e01 (downloaded), s04e02 (not found), s04e03 (downloading).
test("each downloaded episode wears the state subfit gave its file, and one subfit does not know wears nothing", async () => {
  await open(
    house({
      seasons: house().seasons.map((s) => ({
        ...s,
        episodes: s.episodes.map((e) =>
          e.id === "s04e03" || e.id === "s04e04"
            ? { ...e, state: "downloaded" as const }
            : e,
        ),
      })),
    }),
    [
      {
        episode: "s04e01",
        state: "synced",
        processedAt: "2026-11-29T04:00:00Z",
      },
      {
        episode: "s04e03",
        state: "flagged",
        reason: "The best subtitles drift by two seconds.",
      },
      { episode: "s04e04", state: "pending" },
    ],
  );
  await waitFor(() => expect(badge(episodeList()[0])).toBeTruthy());

  const rows = episodeList();
  expect(said(rows[0])).toBe("Subtitles synced");
  expect(badge(rows[0])!.getAttribute("data-sub")).toBe("synced");
  expect(badge(rows[1])).toBeNull();
  expect(said(rows[2])).toBe("Subtitles flagged");
  expect(
    document.getElementById(badge(rows[2])!.getAttribute("aria-describedby")!)!
      .textContent,
  ).toBe("The best subtitles drift by two seconds.");
  expect(said(rows[3])).toBe("Subtitles pending");
});

test("opening an episode shows subfit's reason in words, for a screen that cannot hover", async () => {
  await open(house(), [
    { episode: "s04e01", state: "skipped", reason: "Skipped on purpose." },
  ]);
  await waitFor(() => expect(badge(episodeList()[0])).toBeTruthy());
  expect(said(episodeList()[0])).toBe("Subtitles skipped");

  fireEvent.click(
    within(episodeList()[0]).getByRole("button", { name: /S04E01/ }),
  );
  expect(
    await screen.findByText("Subtitles skipped: Skipped on purpose."),
  ).toBeTruthy();
});

test("a movie's file shows its subtitle state on its row, with the reason spelled out beside its releases", async () => {
  await open(dune({ badge: { state: "downloaded", label: "Downloaded" } }), [
    { state: "flagged", reason: "No Spanish subtitles matched." },
  ]);
  expect(
    await screen.findByRole("button", { name: "Subtitles flagged" }),
  ).toBeTruthy();
  expect(document.querySelector(".ts-facts .sub")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: /\. Releases$/ }));
  expect(
    screen.getByText("Subtitles flagged: No Spanish subtitles matched."),
  ).toBeTruthy();
});

test("with no files listed there are no badges", async () => {
  const { calls } = await open(house(), []);
  await waitFor(() =>
    expect(calls.some((u) => u.pathname.endsWith("/subtitles"))).toBe(true),
  );
  expect(document.querySelector(".fr-subs")).toBeNull();
});

test.each([
  ["answers 502", () => json({ error: "bad gateway" }, 502)],
  ["answers 404", () => json({ error: "no" }, 404)],
  ["answers something that is not the shape", () => json({ nope: 1 })],
])(
  "when the subtitles request %s the title still loads, with no badges and no toast",
  async (_name, answer) => {
    const { calls } = await open(house(), answer());
    await waitFor(() =>
      expect(calls.some((u) => u.pathname.endsWith("/subtitles"))).toBe(true),
    );
    await Promise.resolve();
    expect(document.querySelector(".fr-subs")).toBeNull();
    expect(querySaid("status")).toBeNull();
    expect(querySaid("alert")).toBeNull();
    expect(episodeList()).toHaveLength(5);
  },
);
