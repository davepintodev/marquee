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
import { aboutOf, dune, house, queued, rels } from "./fixtures";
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

test("a row the filter hides is closed, and does not come back open when the filter clears", async () => {
  const { calls } = setupApp(
    titleApi(
      house(),
      (url) =>
        asksForReleases(url)
          ? json({ candidates: [], dropped: [] })
          : undefined,
      aboutOf(),
    ),
    "#/title/series-2",
  );
  await screen.findByRole("heading", { name: "House", level: 1 });
  const alone = row(/^S04E01 Alone/);
  fireEvent.click(alone);
  await screen.findByText(/has nothing for/);
  const asked = () => calls.filter(asksForReleases).length;
  expect(asked()).toBe(1);

  const filter = screen.getByRole("button", {
    name: "Only episodes not downloaded",
  });
  fireEvent.click(filter);
  expect(screen.queryByRole("button", { name: /^S04E01 Alone/ })).toBeNull();

  fireEvent.keyDown(document.body, { key: "Escape" });
  await waitFor(() =>
    expect(window.location.hash).not.toBe("#/title/series-2"),
  );
});

test("clearing the filter shows the row it hid shut, without asking for releases again", async () => {
  const { calls } = setupApp(
    titleApi(
      house(),
      (url) =>
        asksForReleases(url)
          ? json({ candidates: [], dropped: [] })
          : undefined,
      aboutOf(),
    ),
    "#/title/series-2",
  );
  await screen.findByRole("heading", { name: "House", level: 1 });
  fireEvent.click(row(/^S04E01 Alone/));
  await screen.findByText(/has nothing for/);

  const filter = screen.getByRole("button", {
    name: "Only episodes not downloaded",
  });
  fireEvent.click(filter);
  fireEvent.click(filter);

  expect(row(/^S04E01 Alone/).getAttribute("aria-expanded")).toBe("false");
  expect(calls.filter(asksForReleases)).toHaveLength(1);
});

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

test("a replacement in flight over a file on disk is grabbed as a replacement, which the API demands", async () => {
  const title = dune({
    badge: { state: "downloading", label: "Downloading 50%", percent: 50 },
    file: {
      name: "Dune.mkv",
      sizeBytes: 9 * GB,
      release: "Dune.2021.720p.BluRay",
    },
  });
  const { writes } = setupApp(
    titleApi(
      title,
      (url, init) => {
        if (asksForReleases(url)) return json(rels);
        if (url.pathname === "/api/downloads")
          return json({ paused: false, downloads: [] });
        if (init.method === "POST" && url.pathname.endsWith("/grab"))
          return init
            .clone()
            .json()
            .then((b: { replace?: boolean }) =>
              b.replace
                ? json(queued(), 202)
                : json({ error: "the title already has a file" }, 409),
            );
        return undefined;
      },
      aboutOf(),
    ),
    "#/title/movie-1",
  );
  await screen.findByRole("heading", { name: "Dune", level: 1 });
  fireEvent.click(row(/\. Releases$/));
  fireEvent.click(
    await screen.findByRole("button", { name: "Search releases" }),
  );

  fireEvent.click(
    await screen.findByRole("button", {
      name: "Replace file Dune.2021.2160p.WEB-DL",
    }),
  );

  await waitFor(() => expect(writes).toHaveLength(1));
  expect(writes[0].body).toEqual({ replace: true });
  expect(await screen.findByText("Queued")).toBeTruthy();
});

test("Esc on the releases of a title not yet added gives focus back to More actions", async () => {
  const added = dune({
    inLibrary: false,
    monitored: undefined,
    badge: undefined,
    history: [],
  });
  setupApp(
    titleApi(
      added,
      (url) => (asksForReleases(url) ? json(rels) : undefined),
      aboutOf(),
    ),
    "#/title/movie-1",
  );
  await screen.findByRole("heading", { name: "Dune", level: 1 });
  const more = await screen.findByRole("button", { name: "More actions" });
  fireEvent.click(more);
  fireEvent.click(screen.getByRole("button", { name: "Search releases" }));
  await screen.findByRole("table", { name: "Releases for Dune" });

  fireEvent.keyDown(document.body, { key: "Escape" });

  await waitFor(() =>
    expect(screen.queryByRole("region", { name: "File" })).toBeNull(),
  );
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "More actions" }),
    ),
  );
  expect(window.location.hash).toBe("#/title/movie-1");
});
