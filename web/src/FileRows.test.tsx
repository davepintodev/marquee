// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Title } from "./api/types";
import { aboutOf, dune, rels } from "./fixtures";
import { FakeEventSource, json, setupApp, titleApi } from "./testkit";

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

const GB = 1024 ** 3;

const row = (name: RegExp) => screen.getByRole("button", { name });
const asksForReleases = (url: URL) => url.pathname.endsWith("/releases");

const onDisk = (release: string, pick: boolean): Title =>
  dune({
    badge: { state: "downloaded", label: "Downloaded" },
    file: { name: "Dune.mkv", sizeBytes: 9 * GB, release, pick },
  });

test("the pick mark follows a file imported while the releases are open", async () => {
  const now = { title: onDisk(rels.candidates[0].name, false) };
  setupApp(
    titleApi(
      now.title,
      (url) => {
        if (asksForReleases(url)) return json(rels);
        if (url.pathname === "/api/titles/movie-1") return json(now.title);
        return undefined;
      },
      aboutOf(),
    ),
    "#/title/movie-1",
  );
  await screen.findByRole("heading", { name: "Dune", level: 1 });
  fireEvent.click(row(/\. Releases$/));
  await screen.findByRole("table", { name: "Releases for Dune" });
  await waitFor(() =>
    expect(document.querySelector(".fr-row .pick")).not.toBeNull(),
  );

  now.title = onDisk(rels.candidates[1].name, true);
  await waitFor(() => expect(FakeEventSource.open()).toHaveLength(1));
  act(() =>
    FakeEventSource.open()[0].emit("title", {
      titleId: "movie-1",
      badge: now.title.badge,
    }),
  );

  await waitFor(() =>
    expect(document.querySelector(".fr-names .fr-release")?.textContent).toBe(
      "Dune.2021.1080p.BluRay.x264",
    ),
  );
  expect(document.querySelector(".fr-row .pick")).not.toBeNull();
});
