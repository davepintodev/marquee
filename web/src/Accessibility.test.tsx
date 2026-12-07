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
import type { Download, TitleSummary } from "./api/types";
import { aboutOf, dune, queued, rels } from "./fixtures";
import { Notice } from "./Notice";
import releaseCss from "./release.css?raw";
import { ErrorState } from "./State";
import { findSaid, json, setupApp, titleApi, type Handler } from "./testkit";
import { Toaster } from "./Toast";
import { Unlock } from "./Unlock";

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.location.hash = "";
});

const summary = (tmdbId: number, title: string): TitleSummary => ({
  id: `movie-${tmdbId}`,
  tmdbId,
  kind: "movie",
  title,
  year: 2020,
  overview: "",
  posterPath: `/api/images/poster/movie-${tmdbId}`,
  backdropPath: `/api/images/backdrop/movie-${tmdbId}`,
  inLibrary: true,
  monitored: true,
  badge: { state: "downloaded", label: "Downloaded" },
});
const found = [summary(1, "Alien"), summary(2, "Heat")];
const fresh = found.map((t) => ({
  ...t,
  id: `movie-${t.tmdbId + 100}`,
  inLibrary: false,
  monitored: undefined,
  badge: undefined,
}));

const download = (over: Partial<Download> = {}): Download => ({
  id: "dl-1",
  titleId: "movie-1",
  titleName: "Dune",
  releaseName: "Dune.2021.2160p",
  state: "downloading",
  percent: 43,
  bytesDone: 4,
  bytesTotal: 9,
  stalled: false,
  bytesPerSecond: 0,
  ...over,
});

const home: Handler = (url) => {
  if (url.pathname === "/api/wall")
    return json({
      items: found.map((title) => ({ source: "library", title })),
    });
  if (url.pathname === "/api/search") return json({ results: found });
  if (url.pathname === "/api/explore") return json({ shelves: [] });
  if (url.pathname === "/api/health") return json({ checks: [] });
  return json({ error: "nope" }, 404);
};

const activity = (downloads: Download[]): Handler => {
  let list = downloads;
  return (url, init) => {
    if (url.pathname === "/api/wall") return json({ items: [] });
    if (url.pathname === "/api/titles") return json({ titles: [] });
    if (url.pathname === "/api/history") return json({ history: [] });
    if (url.pathname === "/api/downloads")
      return json({ downloads: list, paused: false });
    const one = /^\/api\/downloads\/([^/]+)\/(pause|resume)$/.exec(
      url.pathname,
    );
    if (one && init.method === "POST") {
      list = list.map((d) =>
        d.id !== one[1]
          ? d
          : {
              ...d,
              state:
                one[2] === "pause"
                  ? "paused"
                  : d.percent > 0
                    ? "downloading"
                    : "queued",
            },
      );
      return json(list.find((d) => d.id === one[1]));
    }
    return json({ error: "nope" }, 404);
  };
};

const releaseApi = titleApi(
  dune(),
  (url) => {
    if (url.pathname.endsWith("/releases")) return json(rels);
    if (url.pathname.endsWith("/grab")) return json(queued(), 202);
    return undefined;
  },
  aboutOf({ trailerKey: "abc" }),
);

async function openReleases() {
  setupApp(releaseApi, "#/title/movie-1");
  fireEvent.click(
    await screen.findByRole("button", {
      name: /^Choose (a release yourself|another release)$/,
    }),
  );
  return screen.findByRole("table", { name: "Releases for Dune" });
}

const statuses = () => screen.queryAllByRole("status");

test("the search panel's count lands in a status region that was already there, empty", async () => {
  setupApp(home, "#/grid");
  const before = statuses();
  expect(before.length).toBeGreaterThan(0);

  fireEvent.change(
    screen.getByRole("searchbox", { name: "Search movies and series" }),
    { target: { value: "a" } },
  );

  const said = await waitFor(() => {
    const el = statuses().find((s) => s.textContent === "2 results");
    expect(el).toBeTruthy();
    return el!;
  });
  expect(before).toContain(said);
});

test("Discover's count lands in a status region mounted empty before the titles", async () => {
  let answer: (r: Response) => void = () => {};
  setupApp((url, init) => {
    if (url.pathname === "/api/discover")
      return new Promise<Response>((r) => (answer = r));
    return home(url, init);
  }, "#/explore/discover");
  await screen.findByRole("group", { name: "Discover filters" });
  const empty = statuses().filter((s) => s.textContent === "");

  answer(json({ results: fresh, page: 1, totalPages: 1 }));

  const said = await waitFor(() => {
    const el = statuses().find((s) => s.textContent === "2 titles");
    expect(el).toBeTruthy();
    return el!;
  });
  expect(empty).toContain(said);
});

test("picking a release moves focus to its Queued mark", async () => {
  const table = await openReleases();
  const pick = within(table).getAllByRole("button", { name: /^Pick / })[0];
  pick.focus();
  fireEvent.click(pick);

  await waitFor(() =>
    expect(document.activeElement?.textContent).toBe("Queued"),
  );
});

test("dismissing the toast sends focus back to what raised it", async () => {
  const table = await openReleases();
  const pick = within(table).getAllByRole("button", { name: /^Pick / })[0];
  pick.focus();
  fireEvent.click(pick);
  const dismiss = await screen.findByRole("button", { name: "Dismiss" });
  const queuedMark = document.activeElement;

  dismiss.focus();
  fireEvent.click(dismiss);

  expect(document.activeElement).toBe(queuedMark);
});

function Raised({ gone }: { gone?: boolean }) {
  return (
    <>
      <main data-landing tabIndex={-1}>
        page
      </main>
      {!gone && <button type="button">trigger</button>}
      <Toaster
        toast={{ n: 1, text: "Added.", kind: "ok" }}
        onDismiss={() => {}}
      />
    </>
  );
}

test("a toast whose trigger is gone hands focus to the page, on Esc too", () => {
  render(<Raised gone />);
  const dismiss = screen.getByRole("button", { name: "Dismiss" });
  fireEvent.keyDown(document.body, { key: "Tab" });
  act(() => dismiss.focus());
  // The first Esc only puts the button's tip away.
  fireEvent.keyDown(dismiss, { key: "Escape" });
  expect(document.activeElement).toBe(dismiss);
  fireEvent.keyDown(dismiss, { key: "Escape" });

  expect(document.activeElement).toBe(screen.getByRole("main"));
});

test("a newer toast replacing a focused one does not drop focus", () => {
  const ui = (n: number) => (
    <>
      <button type="button">trigger</button>
      <Toaster
        toast={n ? { n, text: `Added ${n}.`, kind: "ok" } : null}
        onDismiss={() => {}}
      />
    </>
  );
  const view = render(ui(0));
  const trigger = screen.getByRole("button", { name: "trigger" });
  trigger.focus();
  view.rerender(ui(1));
  screen.getByRole("button", { name: "Dismiss" }).focus();

  view.rerender(ui(2));

  expect(document.activeElement).toBe(trigger);
});

test("pausing and resuming keeps focus on the download's own button", async () => {
  setupApp(activity([download()]), "#/activity");
  const pause = await screen.findByRole("button", { name: "Pause Dune" });
  pause.focus();
  fireEvent.click(pause);

  const resume = await screen.findByRole("button", { name: "Resume Dune" });
  await waitFor(() => expect(document.activeElement).toBe(resume));
  fireEvent.click(resume);

  const again = await screen.findByRole("button", { name: "Pause Dune" });
  await waitFor(() => expect(document.activeElement).toBe(again));
});

test("focus stays with a download that Resume folds into Waiting", async () => {
  setupApp(activity([download({ state: "paused", percent: 0 })]), "#/activity");
  const resume = await screen.findByRole("button", { name: "Resume Dune" });
  resume.focus();
  fireEvent.click(resume);

  const waiting = await screen.findByRole("list", { name: "Waiting" });
  await waitFor(() =>
    expect(document.activeElement).toBe(
      within(waiting).getByRole("button", {
        name: "Pause all downloads of Dune",
      }),
    ),
  );
});

test("the release list is a table whose sorted column carries aria-sort", async () => {
  const table = await openReleases();
  const headers = within(table).getAllByRole("columnheader");
  expect(headers.map((h) => h.textContent)).toEqual([
    "Quality",
    "Release",
    "Source",
    "Cache",
    "Size",
    "Action",
  ]);
  const rows = within(table).getAllByRole("row");
  expect(within(rows[1]).getAllByRole("cell")).toHaveLength(6);
  expect(headers.some((h) => h.hasAttribute("aria-sort"))).toBe(false);

  const size = within(headers[4]).getByRole("button", { name: /^Size/ });
  fireEvent.click(size);

  const sorted = within(table).getAllByRole("columnheader")[4];
  expect(sorted.getAttribute("aria-sort")).toBe("descending");
  expect(within(sorted).getByRole("button").hasAttribute("aria-sort")).toBe(
    false,
  );

  fireEvent.click(screen.getByRole("button", { name: /dropped releases/ }));
  const dropped = screen.getByRole("table", { name: "Dropped releases" });
  expect(within(dropped).getAllByRole("columnheader")).toHaveLength(6);
});

test("on a phone the table keeps its column headers, with no hidden sort buttons to tab onto", async () => {
  vi.stubGlobal("innerWidth", 390);
  const table = await openReleases();

  const headers = within(table).getAllByRole("columnheader");
  expect(headers.map((h) => h.textContent)).toContain("Size");
  expect(
    headers.flatMap((h) => within(h).queryAllByRole("button")),
  ).toHaveLength(0);
  expect(releaseCss).not.toMatch(/\.rt-head\s*\{\s*display:\s*none/);
});

test.each([
  ["#/", "marquee"],
  ["#/grid", "Library · marquee"],
  ["#/explore", "Explore · marquee"],
  ["#/explore/discover", "Discover · marquee"],
  ["#/activity", "Activity · marquee"],
  ["#/health", "Health · marquee"],
  ["#/settings", "Settings · marquee"],
  ["#/settings/new-profile", "New profile · marquee"],
  ["#/settings/profile/tv%20safe", "tv safe · marquee"],
])("the tab title at %s is %s", async (hash, title) => {
  document.title = "";
  setupApp(home, hash);
  await waitFor(() => expect(document.title).toBe(title));
});

test("a title and a person name the tab, and closing gives the list its own back", async () => {
  setupApp((url, init) => {
    if (url.pathname === "/api/people/11")
      return json({
        personId: 11,
        name: "Hugh Laurie",
        biography: "",
        profilePath: "",
        knownFor: "Acting",
        credits: [],
      });
    return titleApi(dune())(url, init);
  }, "#/title/movie-1");
  await waitFor(() => expect(document.title).toBe("Dune · marquee"));

  window.location.hash = "#/person/11";
  await waitFor(() => expect(document.title).toBe("Hugh Laurie · marquee"));

  window.location.hash = "#/grid";
  await waitFor(() => expect(document.title).toBe("Library · marquee"));
});

const focusable = () =>
  [
    ...document.querySelectorAll<HTMLElement>(
      "a[href], button, input, select, textarea, [tabindex]:not([tabindex='-1'])",
    ),
  ][0];

test.each([
  ["#/", "marquee"],
  ["#/grid", "Library"],
  ["#/explore", "Explore"],
])(
  "%s has one main, an h1 and a skip link before everything else",
  async (hash, heading) => {
    setupApp(home, hash);
    await screen.findByRole("heading", { level: 1, name: heading });

    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    const main = screen.getByRole("main");
    expect(
      within(main).getByRole("heading", { level: 1, name: heading }),
    ).toBeTruthy();
    const skip = screen.getByRole("link", { name: "Skip to content" });
    expect(focusable()).toBe(skip);

    fireEvent.click(skip);
    expect(document.activeElement).toBe(main);
    expect(window.location.hash).toBe(hash);
  },
);

test("a page over the grid is the only main, with no skip link in front of it", async () => {
  setupApp(home, "#/health");
  await screen.findByRole("heading", { level: 1, name: "Health" });
  expect(screen.getAllByRole("main")).toHaveLength(1);
  expect(screen.queryByRole("link", { name: "Skip to content" })).toBeNull();
});

test("the Posters and Library containers expose their names", async () => {
  setupApp(home, "#/grid");
  expect(await screen.findByRole("region", { name: "Library" })).toBeTruthy();
  expect(screen.getByRole("region", { name: "Posters" })).toBeTruthy();
});

test("the Trailer button announces a dialog and no expanded state", async () => {
  setupApp(releaseApi, "#/title/movie-1");
  const trailer = await screen.findByRole("button", { name: "Trailer" });
  expect(trailer.getAttribute("aria-haspopup")).toBe("dialog");
  expect(trailer.hasAttribute("aria-expanded")).toBe(false);
});

test("a refused token marks the field invalid and points it at the error", async () => {
  render(<Unlock rejected attempt={1} phase="ask" onSubmit={() => {}} />);
  const field = screen.getByLabelText("API token");

  expect(field.getAttribute("autocomplete")).toBe("current-password");
  expect(field.getAttribute("aria-invalid")).toBe("true");
  const error = await findSaid("alert");
  expect(field.getAttribute("aria-describedby")).toBe(error.id);
  expect(error.textContent).toMatch(/not accepted/);
});

test("a first visit has a valid field with no error to point at", () => {
  render(
    <Unlock rejected={false} attempt={0} phase="ask" onSubmit={() => {}} />,
  );
  const field = screen.getByLabelText("API token");
  expect(field.hasAttribute("aria-invalid")).toBe(false);
  expect(field.hasAttribute("aria-describedby")).toBe(false);
});

test("a title opens with focus on the page, not on Close", async () => {
  setupApp(titleApi(dune()), "#/title/movie-1");
  await screen.findByRole("heading", { level: 1, name: "Dune" });
  expect(document.activeElement).toBe(screen.getByRole("main"));
});

test("a person opens with focus on the page, not on Close", async () => {
  setupApp(home, "#/person/11");
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByRole("main")),
  );
});

test("Settings opens with focus on its heading, not on Close", async () => {
  setupApp(home, "#/settings");
  expect(document.activeElement).toBe(
    await screen.findByRole("heading", { level: 1, name: "Settings" }),
  );
});

test("the toast regions wait empty for a toast to be put into them", () => {
  const view = render(<Toaster toast={null} onDismiss={() => {}} />);
  const status = screen.getByRole("status");
  const alert = screen.getByRole("alert");
  expect(status.textContent).toBe("");
  expect(alert.textContent).toBe("");

  view.rerender(
    <Toaster
      toast={{ n: 1, text: "Added.", kind: "ok" }}
      onDismiss={() => {}}
    />,
  );
  expect(status.textContent).toContain("Added.");

  view.rerender(
    <Toaster
      toast={{ n: 2, text: "Broke.", kind: "error" }}
      onDismiss={() => {}}
    />,
  );
  expect(alert.textContent).toContain("Broke.");
  expect(status.textContent).toBe("");
});

test.each([
  ["ErrorState", <ErrorState key="e">Broke.</ErrorState>],
  [
    "Notice",
    <Notice key="n" tone="error">
      Broke.
    </Notice>,
  ],
])("%s mounts its alert empty and fills it after", async (_, ui) => {
  render(ui);
  const alert = screen.getByRole("alert");
  expect(alert.textContent).toBe("");
  await waitFor(() => expect(alert.textContent).toBe("Broke."));
});
