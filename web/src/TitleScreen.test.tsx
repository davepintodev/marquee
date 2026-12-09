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
import type { Title, TitleAbout } from "./api/types";
import { aboutOf, dune, house, profiles, queued } from "./fixtures";
import { createApi } from "./api/client";
import {
  BASE,
  FakeEventSource,
  json,
  setupApp,
  titleApi,
  findSaid,
  querySaid,
  chooseRelease,
  askToRemove,
} from "./testkit";
import { TitleScreen } from "./TitleScreen";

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

const seasonOf = (t: Title, number: number, monitored: boolean): Title => ({
  ...t,
  seasons: t.seasons.map((s) =>
    s.number === number
      ? { ...s, episodes: s.episodes.map((e) => ({ ...e, monitored })) }
      : s,
  ),
});
const episodeList = () =>
  within(screen.getByRole("region", { name: "Episodes" }))
    .queryAllByRole(
      "listitem",
      // The workflow steps inside a running row are list items too.
    )
    .filter((li) => li.hasAttribute("data-slot"));
const episodeRow = (name: RegExp) => screen.getByRole("button", { name });
const open = async (
  title: Title,
  extra?: Parameters<typeof titleApi>[1],
  about: TitleAbout | null = aboutOf(),
) => {
  const world = setupApp(titleApi(title, extra, about), `#/title/${title.id}`);
  await screen.findByRole("heading", { name: title.title, level: 1 });
  return world;
};

test("a series opens on its season with each episode's state on its row, and how much of it is on disk", async () => {
  await open(house());

  expect(
    screen.getByText("2004 · Series · 2 seasons · 6 episodes"),
  ).toBeTruthy();
  expect(screen.getByText("A diagnostician.")).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Season 4" })).toBeTruthy();
  expect(screen.getByText("1 of 4")).toBeTruthy();
  const rows = episodeList();
  expect(rows).toHaveLength(5);
  expect(episodeRow(/^S04E01 Alone, on disk/)).toBeTruthy();
  expect(episodeRow(/^S04E02 Big Baby, Nothing found/)).toBeTruthy();
  expect(
    episodeRow(/^S04E03 You Don't Want to Know, Downloading 40%/),
  ).toBeTruthy();
  expect(rows[3].getAttribute("data-state")).toBe("stalled");
  expect(rows[3].getAttribute("data-off")).toBe("true");
  expect(within(rows[3]).getByText(/no data from this release/)).toBeTruthy();
  expect(
    episodeRow(/^S04E05 Next Week, Airs /).getAttribute("aria-disabled"),
  ).toBe("true");
});

test("the details block has the description, two actions and the four facts, and the scores wear their service's name", async () => {
  await open(house());

  expect(screen.getByRole("button", { name: "Search now" })).toBeTruthy();
  expect(
    screen
      .getByRole("button", { name: "Monitored" })
      .getAttribute("aria-pressed"),
  ).toBe("true");
  const facts = Object.fromEntries(
    [...document.querySelectorAll(".ts-factlist div")].map((d) => [
      d.querySelector("dt")!.textContent,
      d.querySelector("dd")!.textContent,
    ]),
  );
  expect(facts).toEqual({
    Genres: "Drama, Mystery, Comedy",
    Runtime: "44 min",
    Status: "Ended",
    Language: "English",
  });
  const scores = within(
    screen.getByRole("list", { name: "Scores" }),
  ).getAllByRole("listitem");
  expect(scores.map((s) => s.getAttribute("aria-label"))).toEqual([
    "TMDB rating: 8.2 out of 10, 2,900 votes",
    "IMDb rating: 8.4 out of 10, 310,000 votes",
    "Rotten Tomatoes rating: 95 percent",
  ]);
  expect(scores.map((s) => s.textContent)).toEqual(["8.2", "8.4", "95%"]);
});

test("with TMDB's score alone the screen shows that one mark and no empty slot", async () => {
  await open(
    house(),
    undefined,
    aboutOf({
      ratings: [{ source: "tmdb", score: 8.2, scale: 10, votes: 10 }],
    }),
  );
  expect(
    within(screen.getByRole("list", { name: "Scores" })).getAllByRole(
      "listitem",
    ),
  ).toHaveLength(1);

  cleanup();
  await open(house(), undefined, aboutOf({ ratings: [] }));
  expect(screen.queryByRole("list", { name: "Scores" })).toBeNull();
});

test("cast and 'More like this' come from the about, a similar title opens its own page, and a failed about just leaves them out", async () => {
  await open(house());
  expect(screen.getByRole("heading", { name: "Cast" })).toBeTruthy();
  expect(screen.getByText("Gregory House")).toBeTruthy();
  expect(screen.getByText("LE")).toBeTruthy();
  expect(document.querySelector<HTMLImageElement>(".ts-face img")!.src).toBe(
    "http://marquee.test/api/people/11/image",
  );
  fireEvent.click(screen.getByRole("button", { name: "Scrubs, 2001" }));
  await waitFor(() => expect(window.location.hash).toBe("#/title/series-9"));

  cleanup();
  window.location.hash = "";
  await open(house(), undefined, null);
  expect(screen.queryByRole("heading", { name: "Cast" })).toBeNull();
  expect(screen.queryByRole("heading", { name: "More like this" })).toBeNull();
  expect(screen.queryByRole("list", { name: "Scores" })).toBeNull();
  expect(querySaid("alert")).toBeNull();
  expect(screen.getByRole("button", { name: "History" })).toBeTruthy();
});

test("a similar title with no release year shows no year instead of 0", async () => {
  const stub = {
    id: "movie-643376",
    tmdbId: 643376,
    kind: "movie" as const,
    title: "Marley",
    year: 0,
    overview: "",
    posterPath: "/api/images/poster/movie-643376",
    backdropPath: "",
    inLibrary: false,
  };
  await open(house(), undefined, aboutOf({ similar: [stub] }));
  const tile = screen.getByRole("button", { name: "Marley" });
  expect(within(tile).getByText("Marley")).toBeTruthy();
  expect(within(tile).queryByText("0")).toBeNull();
  expect(tile.querySelector("small")).toBeNull();
});

test("a broken cast photo falls back to initials", async () => {
  await open(house());
  fireEvent.error(document.querySelector(".ts-face img")!);
  expect(screen.getByText("HL")).toBeTruthy();
});

test("the cast is one scrolling row with everyone in it, reachable from the keyboard", async () => {
  const cast = Array.from({ length: 15 }, (_, i) => ({
    personId: 100 + i,
    name: `Actor ${i}`,
    character: "",
  }));
  await open(house(), undefined, aboutOf({ cast }));
  expect(document.querySelectorAll(".ts-cast li")).toHaveLength(15);
  expect(
    screen.getByRole("list", { name: "Cast" }).getAttribute("tabindex"),
  ).toBe("0");
  expect(screen.queryByRole("button", { name: /show all/i })).toBeNull();
});

test("the season strip switches seasons, with arrows too, and keeps Specials last", async () => {
  const withSpecials = house();
  withSpecials.seasons = [
    {
      number: 0,
      episodes: [
        {
          id: "s00e01",
          number: 1,
          name: "Pilot cut",
          airDate: "2004-01-01",
          monitored: true,
          state: "downloaded",
        },
      ],
    },
    ...withSpecials.seasons,
  ];
  await open(withSpecials);

  const tabs = screen.getAllByRole("tab");
  expect(tabs.map((t) => t.textContent)).toEqual(["S3", "S4", "SP"]);
  expect(
    screen.getByRole("tab", { name: /^S4,/ }).getAttribute("aria-selected"),
  ).toBe("true");
  fireEvent.click(screen.getByRole("tab", { name: /^S3,/ }));
  expect(screen.getByRole("heading", { name: /Season 3/ })).toBeTruthy();
  expect(episodeList()).toHaveLength(1);

  fireEvent.keyDown(screen.getByRole("tab", { name: /^S3,/ }), {
    key: "End",
  });
  expect(screen.getByRole("heading", { name: /Specials/ })).toBeTruthy();
  expect(document.activeElement).toBe(
    screen.getByRole("tab", { name: /^SP,/ }),
  );
});

test("the season tabs name what they show, start with their visible letters, and own the episode list as their panel", async () => {
  await open(house());

  const selected = screen.getByRole("tab", { selected: true });
  expect(
    selected.getAttribute("aria-label")!.startsWith(selected.textContent!),
  ).toBe(true);
  expect(selected.getAttribute("aria-label")).toMatch(
    /, season \d+, \d+ of \d+ downloaded$/,
  );
  const panel = screen.getByRole("tabpanel");
  expect(selected.getAttribute("aria-controls")).toBe(panel.id);
  expect(panel.getAttribute("aria-labelledby")).toBe(selected.id);
  expect(within(panel).getAllByRole("listitem").length).toBeGreaterThan(0);

  fireEvent.click(screen.getByRole("tab", { name: /^S3,/ }));
  const next = screen.getByRole("tab", { selected: true });
  expect(next.id).not.toBe(selected.id);
  expect(screen.getByRole("tabpanel").getAttribute("aria-labelledby")).toBe(
    next.id,
  );
});

test("the filter lists only what is still wanted, and gives the rest back", async () => {
  await open(house());
  const filter = screen.getByRole("button", {
    name: "Only episodes not downloaded",
  });

  fireEvent.click(filter);
  expect(
    episodeList().map((r) => r.querySelector(".fr-n")!.textContent),
  ).toEqual(["02", "03", "04"]);
  fireEvent.click(filter);
  expect(episodeList()).toHaveLength(5);
});

test("a season with nothing missing says so under 'Missing'", async () => {
  await open(house());
  fireEvent.click(screen.getByRole("tab", { name: /^S3,/ }));
  fireEvent.click(
    screen.getByRole("button", { name: "Only episodes not downloaded" }),
  );
  expect(screen.getByText("Every episode is downloaded.")).toBeTruthy();
});

test("the season button monitors the whole season, says so, and sends one call when pressed twice", async () => {
  let release: (r: Response) => void = () => {};
  const { writes } = await open(house(), (url, init) =>
    init.method === "PUT" && url.pathname === "/api/titles/series-2/seasons/4"
      ? (new Promise<Response>(
          (resolve) => (release = resolve),
        ) as unknown as Response)
      : undefined,
  );
  const button = screen.getByRole("button", { name: "Monitor season" });
  expect(button.getAttribute("aria-pressed")).toBe("false");

  fireEvent.click(button);
  await waitFor(() =>
    expect(button.getAttribute("aria-disabled")).toBe("true"),
  );
  fireEvent.click(button);
  release(json(seasonOf(house(), 4, true)));

  expect((await findSaid("status")).textContent).toBe("Season 4 monitored.");
  expect(button.getAttribute("aria-pressed")).toBe("true");
  expect(writes).toEqual([
    {
      method: "PUT",
      path: "/api/titles/series-2/seasons/4",
      body: { monitored: true },
    },
  ]);
});

test("a monitored season is un-monitored from the same button, and a failure is said in words", async () => {
  const all = seasonOf(house(), 4, true);
  const { writes } = await open(all, (url, init) => {
    if (init.method !== "PUT") return undefined;
    return url.pathname.endsWith("/4")
      ? json({ error: "no such season" }, 404)
      : undefined;
  });

  const button = screen.getByRole("button", { name: "Monitor season" });
  fireEvent.click(button);

  expect((await findSaid("alert")).textContent).toContain("no such season");
  expect(button.getAttribute("aria-pressed")).toBe("true");
  expect(querySaid("status")).toBeNull();
  expect(writes).toEqual([
    {
      method: "PUT",
      path: "/api/titles/series-2/seasons/4",
      body: { monitored: false },
    },
  ]);
});

test("an episode and the title can be un-monitored, and the page shows the answer", async () => {
  const off = house();
  off.seasons[1].episodes[1] = {
    ...off.seasons[1].episodes[1],
    monitored: false,
  };
  const { writes } = await open(house(), (url, init) => {
    if (
      init.method === "PATCH" &&
      url.pathname === "/api/titles/series-2/episodes/s04e02"
    )
      return json(off);
    if (init.method === "PATCH" && url.pathname === "/api/titles/series-2")
      return json(house({ monitored: false }));
  });

  const mark = screen.getByRole("button", { name: "Monitor Big Baby" });
  fireEvent.click(mark);
  await waitFor(() => expect(mark.getAttribute("aria-pressed")).toBe("false"));
  fireEvent.click(screen.getByRole("button", { name: "Monitored" }));
  await waitFor(() =>
    expect(
      screen
        .getByRole("button", { name: "Monitor" })
        .getAttribute("aria-pressed"),
    ).toBe("false"),
  );

  expect(writes).toEqual([
    {
      method: "PATCH",
      path: "/api/titles/series-2/episodes/s04e02",
      body: { monitored: false },
    },
    {
      method: "PATCH",
      path: "/api/titles/series-2",
      body: { monitored: false },
    },
  ]);
});

test("Search now on an episode and on the title skip the backoff", async () => {
  const { writes } = await open(house(), (url, init) =>
    init.method === "POST" && url.pathname.endsWith("/search")
      ? json(house({ historySummary: "Searching now." }))
      : undefined,
  );

  fireEvent.click(
    screen.getByRole("button", { name: "Search now for Big Baby" }),
  );
  await screen.findByText("Searching for Big Baby now.");
  fireEvent.click(screen.getByRole("button", { name: "Search now" }));
  await screen.findByText("Searching for “House” now.");

  expect(writes.map((w) => `${w.method} ${w.path}`)).toEqual([
    "POST /api/titles/series-2/episodes/s04e02/search",
    "POST /api/titles/series-2/search",
  ]);
});

const flow = () => screen.getByRole("region", { name: /^Progress of / });

test("a wanted movie's row says when it searches next, the facts line keeps only year and kind, and Search now starts a search the page follows", async () => {
  const wanted = dune({
    badge: { state: "wanted", label: "Wanted" },
    nextSearchAt: "2026-11-18T14:00:00Z",
    history: [],
    historySummary: "Nothing tried yet.",
  });
  const { writes } = await open(wanted, (url, init) =>
    init.method === "POST" && url.pathname === "/api/titles/movie-1/search"
      ? json({
          ...wanted,
          badge: { state: "searching", label: "Searching" },
          nextSearchAt: null,
        })
      : undefined,
  );
  expect(document.querySelector(".ts-facts")!.textContent).toBe("2021 · Movie");
  expect(screen.getByText("Next search in 2h")).toBeTruthy();
  const search = screen.getByRole("button", { name: "Search now" });
  expect(search.getAttribute("aria-disabled")).toBe("false");
  expect(screen.getAllByRole("button", { name: "Search now" })).toHaveLength(1);

  fireEvent.click(search);
  expect(await screen.findByText("Searching for “Dune” now.")).toBeTruthy();
  await screen.findByRole("button", { name: /^Dune, Searching now/ });
  expect(writes.map((w) => `${w.method} ${w.path}`)).toEqual([
    "POST /api/titles/movie-1/search",
  ]);
  const button = screen.getByRole("button", { name: "Searching…" });
  expect(button.getAttribute("aria-disabled")).toBe("true");
  fireEvent.click(button);
  expect(writes).toHaveLength(1);
});

test("only an episode that is moving carries the steps, under its own row", async () => {
  await open(house());
  expect(
    screen
      .getAllByRole("region", { name: /^Progress of / })
      .map((r) => r.getAttribute("aria-label")),
  ).toEqual([
    "Progress of S04E03 You Don't Want to Know",
    "Progress of S04E04 Sex Kills",
  ]);
  const first = screen.getByRole("region", {
    name: "Progress of S04E03 You Don't Want to Know",
  });
  expect(
    within(first)
      .getAllByRole("listitem")
      .find((li) =>
        li.querySelector(".wkf-label")!.textContent!.startsWith("Download"),
      )!
      .getAttribute("data-status"),
  ).toBe("live");
});

test("only an episode that is waiting for a release offers Search now", async () => {
  await open(house());
  expect(
    screen
      .getAllByRole("button", { name: /^Search now for / })
      .map((b) => b.getAttribute("aria-label")),
  ).toEqual(["Search now for Big Baby"]);
});

test("download progress moves the episode without a reload", async () => {
  const { calls } = await open(house());
  await waitFor(() => expect(FakeEventSource.open().length).toBe(1));
  const before = calls.length;

  FakeEventSource.open()[0].emit("progress", {
    downloadId: "d",
    titleId: "series-2",
    episode: "s04e03",
    state: "downloading",
    percent: 61,
    bytesDone: 61,
    bytesTotal: 100,
  });

  expect(
    await screen.findByRole("button", { name: /, Downloading 61%/ }),
  ).toBeTruthy();
  expect(calls.length).toBe(before);
});

test("TorBox caching progress shows on the episode as Caching, not Downloading", async () => {
  await open(house());
  await waitFor(() => expect(FakeEventSource.open().length).toBe(1));

  FakeEventSource.open()[0].emit("progress", {
    downloadId: "d",
    titleId: "series-2",
    episode: "s04e03",
    state: "caching",
    percent: 42,
    bytesDone: 0,
    bytesTotal: 0,
  });

  expect(
    await screen.findByRole("button", { name: /, Fetching on TorBox 42%/ }),
  ).toBeTruthy();
  expect(screen.queryByText(/Downloading 42%/)).toBeNull();
});

test("an open episode survives the title being refreshed from under it", async () => {
  const { calls } = await open(house(), (url) =>
    url.pathname === "/api/titles/series-2/releases"
      ? json({ candidates: [], dropped: [] })
      : undefined,
  );
  fireEvent.click(screen.getByRole("button", { name: /S04E02 Big Baby/ }));
  await waitFor(() => expect(FakeEventSource.open().length).toBe(1));
  const loads = () =>
    calls.filter((u) => u.pathname === "/api/titles/series-2").length;
  const before = loads();

  FakeEventSource.open()[0].emit("title", { titleId: "series-2" });
  await waitFor(() => expect(loads()).toBe(before + 1));

  expect(
    screen
      .getByRole("button", { name: /S04E02 Big Baby/ })
      .getAttribute("aria-expanded"),
  ).toBe("true");
});

test("a movie has its releases in its one row, and no seasons", async () => {
  await open(dune(), undefined, aboutOf());
  expect(screen.getByRole("region", { name: "File" })).toBeTruthy();
  await chooseRelease();
  expect(episodeRow(/\. Releases$/).getAttribute("aria-expanded")).toBe("true");
  expect(screen.queryByRole("region", { name: "Episodes" })).toBeNull();
  expect(screen.queryAllByRole("tab")).toEqual([]);
  expect(screen.getByText("2021 · Movie")).toBeTruthy();
});

test("a series not in the library says its episodes come once it is added", async () => {
  setupApp((url) => {
    if (url.pathname === "/api/wall")
      return json({
        items: [
          {
            source: "trending",
            title: {
              ...house(),
              inLibrary: false,
              monitored: undefined,
              badge: undefined,
            },
          },
        ],
      });
    return json({ error: "nope" }, 404);
  }, "#/title/series-2");

  expect(
    await screen.findByText(
      "Seasons and episodes show up once the series is added.",
    ),
  ).toBeTruthy();
  expect(screen.getByRole("heading", { name: "House", level: 1 })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Add" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Remove…" })).toBeNull();
});

test("an unknown title says so and offers to try again", async () => {
  setupApp(() => json({ error: "no such title" }, 404), "#/title/series-9");
  expect((await findSaid("alert")).textContent).toContain("no such title");
  expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
});

test("Back and Esc leave the page for the library grid", async () => {
  await open(house());
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  await waitFor(() => expect(window.location.hash).toBe("#/grid"));
  expect(screen.queryByRole("heading", { name: "House", level: 1 })).toBeNull();

  window.location.hash = "#/title/series-2";
  await screen.findByRole("heading", { name: "House", level: 1 });
  fireEvent.keyDown(window, { key: "Escape" });
  await waitFor(() => expect(window.location.hash).toBe("#/grid"));
});

test("Esc folds an open episode first and leaves the page where it is", async () => {
  await open(house(), (url) =>
    url.pathname === "/api/titles/series-2/releases"
      ? json({ candidates: [], dropped: [] })
      : undefined,
  );
  const row = screen.getByRole("button", { name: /S04E02 Big Baby/ });
  fireEvent.click(row);
  await screen.findByText(/No releases for/);

  fireEvent.keyDown(row, { key: "Escape" });

  await waitFor(() => expect(row.getAttribute("aria-expanded")).toBe("false"));
  expect(window.location.hash).toBe("#/title/series-2");
  fireEvent.keyDown(window, { key: "Escape" });
  await waitFor(() => expect(window.location.hash).toBe("#/grid"));
});

test("Esc pressed while an episode row is folding does not leave the page, and neither does Esc with focus on the page body", async () => {
  await open(house(), (url) =>
    url.pathname === "/api/titles/series-2/releases"
      ? json({ candidates: [], dropped: [] })
      : undefined,
  );
  const row = screen.getByRole("button", { name: /S04E02 Big Baby/ });
  fireEvent.click(row);
  await screen.findByText(/No releases for/);

  (document.activeElement as HTMLElement | null)?.blur();
  fireEvent.keyDown(document.body, { key: "Escape" });
  fireEvent.keyDown(document.body, { key: "Escape" });
  expect(window.location.hash).toBe("#/title/series-2");
  await new Promise<void>((resolve) => {
    const mo = new MutationObserver(() => {
      if (row.getAttribute("aria-expanded") !== "false") return;
      mo.disconnect();
      fireEvent.keyDown(document.body, { key: "Escape" });
      resolve();
    });
    mo.observe(row, { attributes: true });
  });
  await waitFor(() => expect(window.location.hash).toBe("#/grid"));
});

test("Esc closes the attempts explanation first, however it was opened, then the open row, then leaves the page", async () => {
  await open(house(), (url) =>
    url.pathname === "/api/titles/series-2/releases"
      ? json({ candidates: [], dropped: [] })
      : undefined,
  );
  fireEvent.click(screen.getByRole("button", { name: "History" }));
  const info = screen.getByRole("button", { name: "About these attempts" });
  const tip = screen.getByRole("tooltip", { hidden: true });
  const row = screen.getByRole("button", { name: /S04E02 Big Baby/ });
  fireEvent.click(row);
  await screen.findByText(/No releases for/);

  fireEvent.mouseEnter(info.parentElement!);
  (document.activeElement as HTMLElement | null)?.blur();
  fireEvent.keyDown(document.body, { key: "Escape" });
  expect(info.parentElement!.hasAttribute("data-dismissed")).toBe(true);
  expect(row.getAttribute("aria-expanded")).toBe("true");
  expect(window.location.hash).toBe("#/title/series-2");

  fireEvent.mouseLeave(info.parentElement!);
  expect(info.parentElement!.hasAttribute("data-dismissed")).toBe(false);
  vi.spyOn(HTMLElement.prototype, "matches").mockImplementation(function (
    this: HTMLElement,
    sel: string,
  ) {
    return sel === ":focus-visible"
      ? this === info
      : Element.prototype.matches.call(this, sel);
  });
  fireEvent.focus(info);
  fireEvent.keyDown(info, { key: "Escape" });
  expect(info.parentElement!.hasAttribute("data-dismissed")).toBe(true);
  expect(row.getAttribute("aria-expanded")).toBe("true");
  expect(tip.hasAttribute("data-open")).toBe(false);

  fireEvent.keyDown(document.body, { key: "Escape" });
  await waitFor(() => expect(row.getAttribute("aria-expanded")).toBe("false"));
  expect(window.location.hash).toBe("#/title/series-2");
});

test("History is closed until opened, and its next try sits inside it, not beside the heading", async () => {
  await open(house());
  const toggle = screen.getByRole("button", { name: "History" });

  expect(
    screen.getByRole("heading", { name: "History", level: 2 }).contains(toggle),
  ).toBe(true);
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  expect(screen.queryByRole("list", { name: "History" })).toBeNull();
  expect(toggle.closest(".ts-sec-head")!.textContent).toBe("History");
  expect(document.querySelector(".ts-facts")!.textContent).not.toMatch(
    /Nothing found|next try|Next search/,
  );
  expect(
    screen.getByRole("heading", { name: "History", level: 2 }).parentElement!
      .textContent,
  ).not.toMatch(/next try|Search now/);

  fireEvent.click(toggle);
  const list = screen.getByRole("list", { name: "History" });
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  expect(within(list).getAllByRole("listitem")).toHaveLength(3);
  fireEvent.click(toggle);
  expect(screen.queryByRole("list", { name: "History" })).toBeNull();
});

test("a failure in History is a reason in bold, a dot and no pill, and a retryable one has a quiet Retry", async () => {
  const { writes } = await open(house(), (url, init) =>
    init.method === "POST" && url.pathname === "/api/history/h2/retry"
      ? json(house({ historySummary: "Searching again." }))
      : undefined,
  );
  fireEvent.click(screen.getByRole("button", { name: "History" }));
  const rows = within(
    screen.getByRole("list", { name: "History" }),
  ).getAllByRole("listitem");

  expect(rows[0].getAttribute("data-failed")).toBe("true");
  expect(rows[0].getAttribute("data-reason")).toBe("stalled");
  expect(within(rows[0]).getByText("Stuck.", { selector: "b" })).toBeTruthy();
  expect(rows[1].getAttribute("data-reason")).toBe("not_video");
  expect(within(rows[1]).queryByRole("button")).toBeNull();
  expect(rows[2].getAttribute("data-failed")).toBeNull();
  expect(rows[0].querySelector(".badge, .reason, .pill")).toBeNull();

  const retryBtn = within(rows[0]).getByRole("button", {
    name: "Retry S04E02",
  });
  expect(retryBtn.classList.contains("link-btn")).toBe(true);
  expect(retryBtn.querySelector("svg")).toBeNull();
  fireEvent.click(retryBtn);
  await screen.findByText("Searching for “House” again.");
  expect(writes).toEqual([
    { method: "POST", path: "/api/history/h2/retry", body: undefined },
  ]);
});

test("opening a movie keeps focus on the page, with its releases still folded", async () => {
  await open(dune());
  expect(episodeRow(/\. Releases$/).getAttribute("aria-expanded")).toBe(
    "false",
  );
  expect(document.activeElement).toBe(screen.getByRole("main"));
});

test("a row and the History fold use the shared trailing rotating chevron", async () => {
  await open(house(), (url) =>
    url.pathname === "/api/titles/series-2/releases"
      ? json({ candidates: [], dropped: [] })
      : undefined,
  );
  const chevron = (el: HTMLElement) =>
    el.querySelector(".fold-chev")?.getAttribute("data-open");

  for (const button of [
    episodeRow(/^S04E02 Big Baby/),
    screen.getByRole("button", { name: "History" }),
  ]) {
    expect(chevron(button)).toBe("false");
    fireEvent.click(button);
    expect(chevron(button)).toBe("true");
  }
});

test("the '?' beside 'next try' explains the attempts on hover, focus or tap, and Esc closes only it", async () => {
  await open(house());
  fireEvent.click(screen.getByRole("button", { name: "History" }));
  const info = screen.getByRole("button", { name: "About these attempts" });
  const tip = screen.getByRole("tooltip", { hidden: true });

  expect(info.getAttribute("aria-expanded")).toBe("false");
  expect(tip.hasAttribute("data-open")).toBe(false);
  expect(tip.textContent).toContain(
    "Tried 3 releases, 1 stuck, 2 not a video, next search in 6h.",
  );
  expect(tip.textContent).toContain("Stuck, ");
  expect(tip.textContent).toContain("Not a video, ");

  fireEvent.click(info);
  expect(info.getAttribute("aria-expanded")).toBe("true");
  expect(tip.hasAttribute("data-open")).toBe(true);

  fireEvent.keyDown(info, { key: "Escape" });
  expect(info.getAttribute("aria-expanded")).toBe("false");
  expect(window.location.hash).toBe("#/title/series-2");

  fireEvent.click(info);
  fireEvent.pointerDown(document.body);
  expect(info.getAttribute("aria-expanded")).toBe("false");
});

test("a title that was never tried has no 'next try' and no '?'", async () => {
  await open(house({ nextSearchAt: null, history: [], historySummary: "" }));
  expect(
    screen.queryByRole("button", { name: "About these attempts" }),
  ).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "History" }));
  expect(screen.getByText("Nothing has happened yet.")).toBeTruthy();
});

const removable = (url: URL, init: Request) =>
  init.method === "DELETE" && url.pathname === "/api/titles/series-2"
    ? new Response(null, { status: 204 })
    : undefined;
const moreActions = () => screen.getByRole("button", { name: "More actions" });

test("Remove… in the ⋯ menu asks in a dialog over the page, with Cancel focused, and the page has no remove group", async () => {
  const { writes } = await open(house(), removable);
  expect(
    screen.queryByRole("group", { name: "Remove from marquee" }),
  ).toBeNull();
  expect(screen.queryByText("Remove from marquee")).toBeNull();
  expect(screen.queryByRole("alertdialog")).toBeNull();

  const dialog = askToRemove();

  expect(screen.getByRole("alertdialog", { name: "Remove “House”?" })).toBe(
    dialog,
  );
  expect(
    within(dialog).getByText(
      "It is no longer searched for. The files on disk stay.",
    ),
  ).toBeTruthy();
  expect(document.activeElement).toBe(
    within(dialog).getByRole("button", { name: "Cancel" }),
  );
  expect(screen.getByRole("main").hasAttribute("inert")).toBe(true);
  expect(moreActions().getAttribute("aria-expanded")).toBe("false");
  expect(writes).toEqual([]);
});

test.each([
  ["Esc", () => fireEvent.keyDown(document.activeElement!, { key: "Escape" })],
  [
    "Cancel",
    () => fireEvent.click(screen.getByRole("button", { name: "Cancel" })),
  ],
  [
    "a press outside",
    () => fireEvent.click(screen.getByRole("alertdialog").parentElement!),
  ],
  ["browser Back", () => void (window.location.hash = "#/grid")],
])(
  "%s closes the remove question without removing, stays on the page and gives focus back to More actions",
  async (_how, close) => {
    const { writes } = await open(house(), removable);
    askToRemove();

    close();

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await waitFor(() => expect(window.location.hash).toBe("#/title/series-2"));
    expect(
      screen.getByRole("heading", { name: "House", level: 1 }),
    ).toBeTruthy();
    expect(document.activeElement).toBe(moreActions());
    expect(screen.getByRole("main").hasAttribute("inert")).toBe(false);
    expect(writes).toEqual([]);
  },
);

test("after the remove question closes, browser Back leaves the page again", async () => {
  await open(house());
  askToRemove();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

  window.location.hash = "#/grid";

  await waitFor(() =>
    expect(
      screen.queryByRole("heading", { name: "House", level: 1 }),
    ).toBeNull(),
  );
  expect(window.location.hash).toBe("#/grid");
});

test("confirming removes the title, goes back to the grid and says the files stay", async () => {
  const { writes, calls } = await open(house(), removable);

  fireEvent.click(
    within(askToRemove()).getByRole("button", { name: "Remove “House”" }),
  );

  await waitFor(() =>
    expect(
      screen.queryByRole("heading", { name: "House", level: 1 }),
    ).toBeNull(),
  );
  expect(window.location.hash).toBe("#/grid");
  expect(writes).toEqual([
    { method: "DELETE", path: "/api/titles/series-2", body: undefined },
  ]);
  expect(calls.some((u) => u.searchParams.has("deleteFiles"))).toBe(false);
  expect((await findSaid("status")).textContent).toBe(
    "Removed “House”. Its files are still on disk.",
  );
});

test("confirming with 'Also delete files from disk' ticked asks for the files to go too", async () => {
  const { calls } = await open(house(), removable);
  const dialog = askToRemove();

  fireEvent.click(
    within(dialog).getByRole("checkbox", {
      name: "Also delete files from disk",
    }),
  );
  fireEvent.click(
    within(dialog).getByRole("button", {
      name: "Remove “House” and delete its files",
    }),
  );

  await waitFor(() =>
    expect(
      screen.queryByRole("heading", { name: "House", level: 1 }),
    ).toBeNull(),
  );
  expect(window.location.hash).toBe("#/grid");
  expect(calls.some((u) => u.searchParams.get("deleteFiles") === "true")).toBe(
    true,
  );
});

test("a failed removal is said in words and the title stays", async () => {
  await open(house(), (_url, init) =>
    init.method === "DELETE"
      ? json({ error: "that title is not in the library" }, 404)
      : undefined,
  );
  fireEvent.click(
    within(askToRemove()).getByRole("button", { name: "Remove “House”" }),
  );

  expect((await findSaid("alert")).textContent).toContain(
    "that title is not in the library",
  );
  expect(window.location.hash).toBe("#/title/series-2");
});

test("the screen's own fade is decided once, when it mounts: a morph in progress suppresses it for good", async () => {
  document.documentElement.setAttribute("data-morph", "");
  try {
    await open(house());
    expect(screen.getByRole("main").hasAttribute("data-enter")).toBe(false);
    document.documentElement.removeAttribute("data-morph");
    fireEvent.click(screen.getByRole("button", { name: "History" }));
    expect(screen.getByRole("main").hasAttribute("data-enter")).toBe(false);
  } finally {
    document.documentElement.removeAttribute("data-morph");
  }
  cleanup();
  window.location.hash = "";
  await open(house());
  expect(screen.getByRole("main").hasAttribute("data-enter")).toBe(true);
});

const withProfiles =
  (extra?: Parameters<typeof titleApi>[1]): Parameters<typeof titleApi>[1] =>
  (url, init) =>
    url.pathname === "/api/profiles" ? json(profiles) : extra?.(url, init);
const profilePicker = () =>
  screen.findByRole("combobox", {
    name: "Quality profile",
  }) as Promise<HTMLSelectElement>;

test("a title in the library shows its profile, the default of its kind when it has none of its own", async () => {
  await open(dune(), withProfiles());
  expect((await profilePicker()).value).toBe("tv-safe");

  cleanup();
  window.location.hash = "";
  await open(dune({ profile: "everything" }), withProfiles());
  expect((await profilePicker()).value).toBe("everything");
});

test("changing the profile saves it and says so", async () => {
  const { writes } = await open(
    dune(),
    withProfiles((url, init) =>
      init.method === "PATCH" && url.pathname === "/api/titles/movie-1"
        ? json(dune({ profile: "everything" }))
        : undefined,
    ),
  );

  fireEvent.change(await profilePicker(), { target: { value: "everything" } });

  expect((await findSaid("status")).textContent).toBe(
    "“Dune” now uses the everything profile.",
  );
  expect(writes).toEqual([
    {
      method: "PATCH",
      path: "/api/titles/movie-1",
      body: { profile: "everything" },
    },
  ]);
  expect((await profilePicker()).value).toBe("everything");
});

test("a refused profile change is said in words and the picker goes back to the saved profile", async () => {
  await open(
    dune({ profile: "everything" }),
    withProfiles((_url, init) =>
      init.method === "PATCH"
        ? json({ error: "unknown profile" }, 400)
        : undefined,
    ),
  );

  fireEvent.change(await profilePicker(), { target: { value: "tv-safe" } });

  expect((await findSaid("alert")).textContent).toContain("unknown profile");
  expect((await profilePicker()).value).toBe("everything");
  expect(querySaid("status")).toBeNull();
});

test("without profiles from the API the screen has no picker", async () => {
  await open(dune());
  await screen.findByRole("button", { name: "More actions" });
  expect(
    screen.queryByRole("combobox", { name: "Quality profile" }),
  ).toBeNull();
});

test("a title with no release year shows just its kind in the facts line", async () => {
  await open(dune({ year: 0 }));
  expect(document.querySelector(".ts-facts")!.firstChild!.textContent).toBe(
    "Movie",
  );
  cleanup();

  await open(house({ year: 0 }));
  expect(document.querySelector(".ts-facts")!.textContent).toMatch(
    /^Series · 2 seasons · 6 episodes/,
  );
});

test("the facts line of the title still loading shows no year 0 either", () => {
  const seed = {
    id: "movie-9",
    tmdbId: 9,
    kind: "movie" as const,
    title: "Marley",
    year: 0,
    overview: "",
    posterPath: "",
    backdropPath: "",
    inLibrary: false,
  };
  const api = createApi({
    baseUrl: BASE,
    fetch: (() => new Promise(() => {})) as unknown as typeof fetch,
  });
  render(
    <TitleScreen
      api={api}
      id={seed.id}
      seed={seed}
      onClose={() => {}}
      onChanged={() => {}}
      onRemoved={() => {}}
      onToast={() => {}}
      onHidden={() => {}}
    />,
  );
  expect(document.querySelector(".ts-facts")!.textContent).toBe("Movie");
});

const unadded = (t: Title): Title => ({
  ...t,
  inLibrary: false,
  monitored: undefined,
  badge: undefined,
  history: [],
});
const trailerButton = () => screen.queryByRole("button", { name: "Trailer" });
const frame = () => document.querySelector("iframe");

test("a title in the library opens its trailer in a modal from the Trailer button, loaded only on the click", async () => {
  const { calls } = await open(
    dune(),
    undefined,
    aboutOf({ trailerKey: "abc123XYZ_-" }),
  );
  const button = await screen.findByRole("button", { name: "Trailer" });
  expect(frame()).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.documentElement.innerHTML).not.toMatch(/youtube/i);
  expect(calls.every((u) => !/youtube/i.test(u.host))).toBe(true);

  fireEvent.click(button);

  const dialog = screen.getByRole("dialog", { name: "Trailer: Dune" });
  const src = new URL(
    within(dialog).getByTitle("Trailer: Dune").getAttribute("src")!,
  );
  expect(src.origin).toBe("https://www.youtube-nocookie.com");
  expect(src.pathname).toBe("/embed/abc123XYZ_-");
  expect(src.searchParams.get("autoplay")).toBe("1");
  expect(button.getAttribute("data-open")).toBe("true");
  expect(document.querySelector(".ts-hero iframe")).toBeNull();
  expect(window.location.hash).toBe("#/title/movie-1");
});

test("the trailer modal closes with Esc without leaving the page, with its close button and with a click on the backdrop, and focus goes back to Trailer", async () => {
  await open(dune(), undefined, aboutOf({ trailerKey: "abc123" }));
  const button = await screen.findByRole("button", { name: "Trailer" });

  fireEvent.click(button);
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(window.location.hash).toBe("#/title/movie-1");
  expect(document.activeElement).toBe(button);

  fireEvent.click(button);
  fireEvent.click(screen.getByRole("button", { name: "Close trailer" }));
  expect(screen.queryByRole("dialog")).toBeNull();

  fireEvent.click(button);
  const dialog = screen.getByRole("dialog");
  fireEvent.click(within(dialog).getByTitle("Trailer: Dune"));
  expect(screen.queryByRole("dialog")).toBeTruthy();
  fireEvent.click(dialog);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(window.location.hash).toBe("#/title/movie-1");
});

test("the trailer takes focus back to Close once its video loads, and the dialog says Esc may not reach the video", async () => {
  await open(dune(), undefined, aboutOf({ trailerKey: "abc123" }));
  fireEvent.click(await screen.findByRole("button", { name: "Trailer" }));
  const dialog = screen.getByRole("dialog", { name: "Trailer: Dune" });
  const close = screen.getByRole("button", { name: "Close trailer" });
  expect(dialog.getAttribute("aria-describedby")).toBeTruthy();
  expect(dialog.textContent).toMatch(/Esc does not reach the video/);

  act(() => frame()!.focus());
  fireEvent.load(frame()!);

  expect(document.activeElement).toBe(close);
});

test("a series in the library has the same Trailer button and modal", async () => {
  await open(house(), undefined, aboutOf({ trailerKey: "abc123" }));
  fireEvent.click(await screen.findByRole("button", { name: "Trailer" }));
  expect(screen.getByRole("dialog", { name: "Trailer: House" })).toBeTruthy();
});

test("a movie not in the library has the Trailer button too, and nothing from YouTube is requested before the click", async () => {
  const { calls } = await open(
    unadded(dune()),
    undefined,
    aboutOf({ trailerKey: "abc123XYZ_-" }),
  );
  const button = await screen.findByRole("button", { name: "Trailer" });
  expect(frame()).toBeNull();
  expect(document.documentElement.innerHTML).not.toMatch(/youtube/i);
  expect(calls.every((u) => !/youtube/i.test(u.host))).toBe(true);
  expect(document.querySelector(".ts-body iframe")).toBeNull();

  fireEvent.click(button);

  const src = new URL(frame()!.getAttribute("src")!);
  expect(src.origin).toBe("https://www.youtube-nocookie.com");
  expect(src.pathname).toBe("/embed/abc123XYZ_-");
  expect(screen.getByRole("dialog", { name: "Trailer: Dune" })).toBeTruthy();
});

test("a movie not in the library gets its row and asks AIOStreams only after one Choose release click", async () => {
  const { calls } = await open(unadded(dune()), undefined, aboutOf());
  const search = await screen.findByRole("button", { name: "Choose release" });
  const asked = () => calls.filter((u) => /releases/.test(u.pathname)).length;
  expect(screen.queryByRole("region", { name: "File" })).toBeNull();
  expect(search.closest(".ts-fold-panel")).toBeTruthy();
  expect(asked()).toBe(0);

  fireEvent.click(search);
  const row = episodeRow(/\. Releases$/);
  await waitFor(() => expect(document.activeElement).toBe(row));
  expect(row.getAttribute("aria-expanded")).toBe("true");
  await waitFor(() => expect(asked()).toBe(1));
});

test("a series not in the library has the Trailer button and a line about episodes, and no Episodes section", async () => {
  await open(unadded(house()), undefined, aboutOf({ trailerKey: "abc123" }));
  fireEvent.click(await screen.findByRole("button", { name: "Trailer" }));
  expect(frame()!.getAttribute("src")).toContain(
    "youtube-nocookie.com/embed/abc123",
  );
  expect(
    screen.getByText("Seasons and episodes show up once the series is added."),
  ).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "Episodes" })).toBeNull();
});

test("a title not in the library without a trailer has neither the button nor the player", async () => {
  await open(unadded(dune()), undefined, aboutOf());
  await screen.findByRole("list", { name: "Scores" });
  expect(trailerButton()).toBeNull();
  expect(screen.queryByRole("button", { name: /play trailer/i })).toBeNull();
});

test("a title without a trailer has no Trailer button", async () => {
  await open(dune(), undefined, aboutOf());
  await screen.findByRole("list", { name: "Scores" });
  expect(screen.queryByRole("button", { name: /trailer/i })).toBeNull();
});

const actionNames = () =>
  [...document.querySelectorAll(".ts-actions button")]
    .filter((b) => !b.closest(".ts-fold-panel"))
    .map((b) => b.getAttribute("aria-label") ?? b.textContent);
const menu = () =>
  document.getElementById(
    moreActions().getAttribute("aria-controls")!,
  ) as HTMLElement;
const menuButtons = () =>
  within(menu())
    .getAllByRole("button")
    .map((b) => b.textContent);

test("the action row is the primary then Trailer, Monitored as a pressed toggle and More actions", async () => {
  await open(house(), undefined, aboutOf({ trailerKey: "abc123" }));
  await screen.findByRole("button", { name: "Trailer" });

  expect(actionNames()).toEqual([
    "Search now",
    "Trailer",
    "Monitored",
    "More actions",
  ]);
  expect(
    screen
      .getByRole("button", { name: "Monitored" })
      .getAttribute("aria-pressed"),
  ).toBe("true");
  expect(menuButtons()).toEqual(["Recheck files", "Remove…"]);
});

const downloadedDune = () =>
  dune({
    badge: { state: "downloaded", label: "Downloaded" },
    file: { name: "Dune.mkv", sizeBytes: 1024 ** 3 },
  });

test("a movie on disk leads with Replace file, which opens its releases, and rechecks from the ⋯ menu", async () => {
  await open(downloadedDune(), (url) =>
    url.pathname === "/api/titles/movie-1/releases"
      ? json({ candidates: [], dropped: [] })
      : undefined,
  );
  expect(actionNames()).toEqual(["Replace file", "Monitored", "More actions"]);
  expect(menuButtons()).toEqual(["Recheck file", "Remove…"]);

  fireEvent.click(screen.getByRole("button", { name: "Replace file" }));

  const row = episodeRow(/\. Releases$/);
  await waitFor(() => expect(document.activeElement).toBe(row));
  expect(row.getAttribute("aria-expanded")).toBe("true");
});

test("a series on disk leads with Recheck files, which the ⋯ menu then leaves out", async () => {
  const { writes } = await open(
    house({ badge: { state: "downloaded", label: "Downloaded" } }),
    (url, init) =>
      init.method === "POST" && url.pathname === "/api/titles/series-2/rescan"
        ? json(house({ badge: { state: "downloaded", label: "Downloaded" } }))
        : undefined,
  );
  expect(actionNames()).toEqual(["Recheck files", "Monitored", "More actions"]);
  expect(menuButtons()).toEqual(["Remove…"]);

  fireEvent.click(screen.getByRole("button", { name: "Recheck files" }));

  await findSaid("status");
  expect(writes).toEqual([
    { method: "POST", path: "/api/titles/series-2/rescan", body: undefined },
  ]);
});

test.each(["wanted", "not_found"] as const)(
  "a %s title leads with Search now",
  async (state) => {
    await open(dune({ badge: { state, label: state } }));
    expect(actionNames()).toEqual(["Search now", "Monitored", "More actions"]);
  },
);

test("a monitored title whose badge is missing (nothing aired yet) keeps its toggle and leads with Search now, not Monitor", async () => {
  await open(dune({ badge: { state: "missing", label: "Not monitored" } }));
  expect(actionNames()).toEqual(["Search now", "Monitored", "More actions"]);
});

test("an unmonitored title with no file leads with Monitor, with no second toggle, and monitors on the press", async () => {
  const { writes } = await open(dune({ monitored: false }), (url, init) =>
    init.method === "PATCH" && url.pathname === "/api/titles/movie-1"
      ? json(dune({ badge: { state: "wanted", label: "Wanted" } }))
      : undefined,
  );
  expect(actionNames()).toEqual(["Monitor", "More actions"]);

  fireEvent.click(screen.getByRole("button", { name: "Monitor" }));

  await screen.findByRole("button", { name: "Search now" });
  expect(writes).toEqual([
    {
      method: "PATCH",
      path: "/api/titles/movie-1",
      body: { monitored: true },
    },
  ]);
  expect(
    screen
      .getByRole("button", { name: "Monitored" })
      .getAttribute("aria-pressed"),
  ).toBe("true");
});

test("a title not in the library leads with Add and has no ⋯ remove", async () => {
  await open(unadded(dune()));
  expect(screen.getByRole("button", { name: "Add" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Remove…" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Search now" })).toBeNull();
});

test("a stalled title leads with Try another, which drops its download", async () => {
  let dropped = false;
  const { writes } = await open(
    dune({ badge: { state: "stalled", label: "Stuck" } }),
    (url, init) => {
      if (url.pathname === "/api/titles/movie-1/downloads/cancel") {
        dropped = true;
        return new Response(null, { status: 204 });
      }
      if (
        dropped &&
        init.method === "GET" &&
        url.pathname === "/api/titles/movie-1"
      )
        return json(dune({ badge: { state: "wanted", label: "Wanted" } }));
      return undefined;
    },
  );

  fireEvent.click(screen.getByRole("button", { name: "Try another" }));

  await screen.findByRole("button", { name: "Search now" });
  expect((await findSaid("status")).textContent).toBe(
    "Skipped the stuck release. Searching for another.",
  );
  expect(writes).toEqual([
    {
      method: "POST",
      path: "/api/titles/movie-1/downloads/cancel",
      body: undefined,
    },
  ]);
});

test("a stalled download says what happens and offers Try another on its row, which drops only that one", async () => {
  const { writes } = await open(
    dune({ badge: { state: "stalled", label: "Stuck", percent: 40 } }),
    (url, init) => {
      if (url.pathname === "/api/downloads")
        return json({
          paused: false,
          downloads: [queued({ state: "downloading", stalled: true })],
        });
      if (init.method === "POST" && url.pathname.endsWith("/cancel"))
        return new Response(null, { status: 204 });
      return undefined;
    },
  );
  const progress = await screen.findByRole("region", {
    name: "Progress of Dune",
  });
  expect(screen.getByText("No data from this release")).toBeTruthy();
  const again = await within(progress).findByRole("button", {
    name: "Try another",
  });
  // The explanation lives in the stalled step's tip, not on the page.
  const why =
    "No data for a minute. If it stays stuck, the next release is tried.";
  expect(within(progress).queryByText(why, { selector: "p" })).toBeNull();
  const step = within(progress).getByRole("button", {
    name: new RegExp(`^Download, .* · ${why}$`),
  });
  fireEvent.pointerDown(step, { pointerType: "touch" });
  fireEvent.pointerUp(step, { pointerType: "touch" });
  fireEvent.click(step);
  expect(
    [...document.querySelectorAll(".tip:not([hidden])")].map(
      (t) => t.textContent,
    ),
  ).toEqual([`Download · ${why}`]);

  fireEvent.click(again);

  expect((await findSaid("status")).textContent).toBe(
    "Skipped the stuck release. Searching for another.",
  );
  expect(writes.map((w) => `${w.method} ${w.path}`)).toEqual([
    `POST /api/downloads/${queued().id}/cancel`,
  ]);
});

const downloading = () =>
  dune({
    badge: { state: "downloading", label: "Downloading 40%", percent: 40 },
  });
const transfers =
  (state: () => "downloading" | "paused"): Parameters<typeof titleApi>[1] =>
  (url, init) => {
    const download = queued({ state: state(), percent: 40 });
    if (url.pathname === "/api/downloads")
      return json({ paused: false, downloads: [download] });
    if (init.method !== "POST") return undefined;
    if (url.pathname.endsWith("/downloads/cancel"))
      return new Response(null, { status: 204 });
    if (url.pathname.includes("/downloads/"))
      return json({ downloads: [download] });
    return undefined;
  };

test("a downloading title leads with Pause, then Resume, and the workflow says it is paused", async () => {
  let state: "downloading" | "paused" = "downloading";
  const answer = transfers(() => state)!;
  const { writes } = await open(downloading(), (url, init) => {
    if (url.pathname === "/api/titles/movie-1/downloads/pause")
      state = "paused";
    if (url.pathname === "/api/titles/movie-1/downloads/resume")
      state = "downloading";
    return answer(url, init);
  });

  fireEvent.click(screen.getByRole("button", { name: "Pause" }));
  fireEvent.click(await screen.findByRole("button", { name: "Resume" }));
  await screen.findByRole("button", { name: "Pause" });

  expect(writes.map((w) => `${w.method} ${w.path}`)).toEqual([
    "POST /api/titles/movie-1/downloads/pause",
    "POST /api/titles/movie-1/downloads/resume",
  ]);
});

test("a Resume the server leaves paused (Pause all is on) keeps Resume and the strip's Paused in step", async () => {
  await open(
    downloading(),
    transfers(() => "paused"),
  );

  fireEvent.click(await screen.findByRole("button", { name: "Resume" }));

  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Resume" }).getAttribute("aria-busy"),
    ).toBe("false"),
  );
  expect(screen.queryByRole("button", { name: "Pause" })).toBeNull();
  expect(
    screen.getByRole("button", { name: /^Dune, Paused at 40%/ }),
  ).toBeTruthy();
});

test("a download paused elsewhere turns Pause into Resume when the title's live event arrives", async () => {
  let state: "downloading" | "paused" = "downloading";
  await open(
    downloading(),
    transfers(() => state),
  );
  await screen.findByRole("button", { name: "Pause" });

  state = "paused";
  FakeEventSource.open()[0].emit("title", { titleId: "movie-1" });

  await screen.findByRole("button", { name: "Resume" });
  expect(
    screen.getByRole("button", { name: /^Dune, Paused at 40%/ }),
  ).toBeTruthy();
});

test("a paused title whose queue can no longer be read falls back to Pause, not a stale Resume", async () => {
  let fail = false;
  const answer = transfers(() => "paused")!;
  await open(downloading(), (url, init) =>
    fail && url.pathname === "/api/downloads"
      ? json({ error: "down" }, 500)
      : answer(url, init),
  );
  await screen.findByRole("button", { name: "Resume" });

  fail = true;
  FakeEventSource.open()[0].emit("title", { titleId: "movie-1" });

  await screen.findByRole("button", { name: "Pause" });
});

test("a title with one download paused and another still moving leads with Pause", async () => {
  await open(downloading(), (url) =>
    url.pathname === "/api/downloads"
      ? json({
          paused: false,
          downloads: [
            queued({ id: "d1", state: "paused", percent: 40 }),
            queued({ id: "d2", state: "downloading", percent: 10 }),
          ],
        })
      : undefined,
  );

  await screen.findByRole("button", { name: "Pause" });
  await new Promise((r) => setTimeout(r, 50));
  expect(screen.queryByRole("button", { name: "Resume" })).toBeNull();
});

test("a title opened while its download is paused leads with Resume and reads Paused", async () => {
  await open(
    downloading(),
    transfers(() => "paused"),
  );

  await screen.findByRole("button", { name: "Resume" });
  expect(
    screen.getByRole("button", { name: /^Dune, Paused at 40%/ }),
  ).toBeTruthy();
  expect(
    within(flow()).getByText("Paused", { selector: "[aria-live]" }),
  ).toBeTruthy();
  expect(within(flow()).queryByText(/Downloading/)).toBeNull();
});

test("Cancel download is in the ⋯ menu only while there is a download, and cancels it", async () => {
  const { writes } = await open(
    downloading(),
    transfers(() => "downloading"),
  );
  expect(menuButtons()).toEqual(["Cancel download", "Recheck file", "Remove…"]);

  fireEvent.click(moreActions());
  fireEvent.click(screen.getByRole("button", { name: "Cancel download" }));

  expect((await findSaid("status")).textContent).toBe(
    "Cancelled the download of “Dune”. Looking for other releases.",
  );
  expect(moreActions().getAttribute("aria-expanded")).toBe("false");
  expect(writes.map((w) => `${w.method} ${w.path}`)).toEqual([
    "POST /api/titles/movie-1/downloads/cancel",
  ]);
});

test.each([
  ["Esc", () => fireEvent.keyDown(document.activeElement!, { key: "Escape" })],
  ["browser Back", () => void (window.location.hash = "#/grid")],
])(
  "%s closes the ⋯ menu, gives focus back to More actions and stays on the page",
  async (_how, close) => {
    await open(house());
    fireEvent.click(moreActions());
    expect(moreActions().getAttribute("aria-expanded")).toBe("true");
    within(menu()).getByRole("button", { name: "Recheck files" }).focus();

    close();

    await waitFor(() =>
      expect(moreActions().getAttribute("aria-expanded")).toBe("false"),
    );
    expect(document.activeElement).toBe(moreActions());
    await waitFor(() => expect(window.location.hash).toBe("#/title/series-2"));
    expect(
      screen.getByRole("heading", { name: "House", level: 1 }),
    ).toBeTruthy();
  },
);

test("a dry-run movie shows the release marquee would grab and that nothing was downloaded", async () => {
  await open(
    dune({
      badge: { state: "wanted", label: "Wanted" },
      history: [
        {
          id: "w1",
          at: "2026-11-18T11:00:00Z",
          kind: "would_grab",
          titleId: "movie-1",
          titleName: "Dune",
          message:
            "Would download Dune.2021.2160p.WEB-DL. Dry run is on, so nothing was.",
          retryable: false,
        },
      ],
    }),
  );
  expect(screen.getByText("Dry run: nothing downloaded")).toBeTruthy();
  expect(
    screen.getByText("Would download Dune.2021.2160p.WEB-DL"),
  ).toBeTruthy();
});

test("a movie being downloaded names its release from the queue and shows its progress", async () => {
  const { calls } = await open(
    dune({
      badge: { state: "downloading", label: "Downloading 40%", percent: 40 },
    }),
    (url) =>
      url.pathname === "/api/downloads"
        ? json({
            paused: false,
            downloads: [
              {
                id: "d1",
                titleId: "movie-1",
                titleName: "Dune",
                releaseName: "Dune.2021.1080p.BluRay-GRP",
                state: "downloading",
                percent: 40,
                bytesDone: 4 * 1024 ** 3,
                bytesTotal: 10 * 1024 ** 3,
                stalled: false,
                bytesPerSecond: 0,
              },
            ],
          })
        : undefined,
  );
  await within(flow()).findByText("Dune.2021.1080p.BluRay-GRP");
  expect(
    screen.getByRole("button", { name: /^Dune, Downloading 40%/ }),
  ).toBeTruthy();
  expect(
    screen
      .getByRole("progressbar", { name: "Download" })
      .getAttribute("aria-valuenow"),
  ).toBe("40");
  expect(within(flow()).getByText("4 of 10 GB")).toBeTruthy();
  expect(calls.some((u) => u.pathname.endsWith("/releases"))).toBe(false);
});

test("a title not in the library has no workflow", async () => {
  await open(unadded(dune()));
  expect(screen.queryByRole("region", { name: /^Progress of / })).toBeNull();
});
