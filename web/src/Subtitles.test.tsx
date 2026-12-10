// @vitest-environment jsdom
import { cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { SubtitleFile, Title } from "./api/types";
import { aboutOf, house } from "./fixtures";
import { json, setupApp, titleApi } from "./testkit";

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
test("with no files listed there are no badges", async () => {
  const { calls } = await open(house(), []);
  await waitFor(() =>
    expect(calls.some((u) => u.pathname.endsWith("/subtitles"))).toBe(true),
  );
  expect(document.querySelector(".fr-subs")).toBeNull();
});
