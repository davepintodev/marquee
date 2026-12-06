// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Title, TitleAbout } from "./api/types";
import { aboutOf, dune, house, profiles } from "./fixtures";
import { createApi } from "./api/client";
import { BASE, FakeEventSource, json, setupApp, titleApi } from "./testkit";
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
  within(screen.getByRole("list", { name: /episodes$/ })).getAllByRole(
    "listitem",
  );
const open = async (
  title: Title,
  extra?: Parameters<typeof titleApi>[1],
  about: TitleAbout | null = aboutOf(),
) => {
  const world = setupApp(titleApi(title, extra, about), `#/title/${title.id}`);
  await screen.findByRole("heading", { name: title.title, level: 1 });
  return world;
};

test("a series opens on its season with each episode's state, and 'N missing' on the season row", async () => {
  await open(house());

  expect(
    screen.getByText("2004 · Series · 2 seasons · 6 episodes"),
  ).toBeTruthy();
  expect(screen.getByText("A diagnostician.")).toBeTruthy();
  const row = screen.getByRole("heading", { name: /Season 4/ });
  expect(row.textContent).toBe("Season 41 of 4 · 1 missing · 1 not aired");
  const rows = episodeList();
  expect(rows).toHaveLength(5);
  expect(within(rows[0]).getByText("Downloaded")).toBeTruthy();
  expect(within(rows[1]).getByText("Not found")).toBeTruthy();
  expect(
    within(rows[1]).getByText(/nothing found · next try in 6h/i),
  ).toBeTruthy();
  expect(within(rows[2]).getByText("Downloading 40%")).toBeTruthy();
  expect(within(rows[3]).getByText("Stalled")).toBeTruthy();
  expect(within(rows[3]).getByText("Not monitored")).toBeTruthy();
  expect(within(rows[4]).getByText("Not aired yet")).toBeTruthy();
  expect(
    within(rows[4])
      .getByRole("button", { name: /S04E05 Next Week/ })
      .getAttribute("aria-disabled"),
  ).toBe("true");
});

test("the details block has the description, two actions and the four facts, and the scores wear their service's name", async () => {
  await open(house());

  expect(screen.getByRole("button", { name: "Search now" })).toBeTruthy();
  expect(
    screen
      .getByRole("button", { name: "Monitored. Stop monitoring this title" })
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
  expect(screen.getAllByRole("img", { hidden: true }).length).toBeGreaterThan(
    0,
  );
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
  expect(screen.queryByRole("alert")).toBeNull();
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
  expect(tabs.map((t) => t.textContent)).toEqual(["3", "4", "SP"]);
  expect(
    screen
      .getByRole("tab", { name: /^Season 4/ })
      .getAttribute("aria-selected"),
  ).toBe("true");
  fireEvent.click(screen.getByRole("tab", { name: /^Season 3/ }));
  expect(screen.getByRole("heading", { name: /Season 3/ })).toBeTruthy();
  expect(episodeList()).toHaveLength(1);

  fireEvent.keyDown(screen.getByRole("tab", { name: /^Season 3/ }), {
    key: "End",
  });
  expect(screen.getByRole("heading", { name: /Specials/ })).toBeTruthy();
  expect(document.activeElement).toBe(
    screen.getByRole("tab", { name: /^Specials/ }),
  );
});

test("a season folds from its row, and 'Missing' lists only what is still wanted", async () => {
  await open(house());
  const toggle = screen.getByRole("button", { name: /Season 4/ });

  fireEvent.click(screen.getByRole("button", { name: "Missing" }));
  expect(
    episodeList().map((r) => r.querySelector(".ts-ep-n")!.textContent),
  ).toEqual(["02", "03", "04"]);
  fireEvent.click(screen.getByRole("button", { name: "All" }));
  expect(episodeList()).toHaveLength(5);

  fireEvent.click(toggle);
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  expect(screen.queryByRole("list", { name: /episodes$/ })).toBeNull();
  fireEvent.click(toggle);
  expect(episodeList()).toHaveLength(5);
});

test("a season with nothing missing says so under 'Missing'", async () => {
  await open(house());
  fireEvent.click(screen.getByRole("tab", { name: /^Season 3/ }));
  fireEvent.click(screen.getByRole("button", { name: "Missing" }));
  expect(screen.getByText("Nothing is missing from this season.")).toBeTruthy();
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
  const button = screen.getByRole("button", { name: "Monitoring 4 of 5" });

  fireEvent.click(button);
  await waitFor(() =>
    expect(button.getAttribute("aria-disabled")).toBe("true"),
  );
  fireEvent.click(button);
  release(json(seasonOf(house(), 4, true)));

  expect((await screen.findByRole("status")).textContent).toBe(
    "Season 4 monitored.",
  );
  expect(
    screen.getByRole("button", { name: "Monitoring season" }),
  ).toBeTruthy();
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

  fireEvent.click(screen.getByRole("button", { name: "Monitoring season" }));

  expect((await screen.findByRole("alert")).textContent).toContain(
    "no such season",
  );
  expect(
    screen.getByRole("button", { name: "Monitoring season" }),
  ).toBeTruthy();
  expect(screen.queryByRole("status")).toBeNull();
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

  fireEvent.click(
    screen.getByRole("button", { name: "Monitored. Stop monitoring Big Baby" }),
  );
  await screen.findByRole("button", {
    name: "Not monitored. Monitor Big Baby",
  });
  fireEvent.click(
    screen.getByRole("button", {
      name: "Monitored. Stop monitoring this title",
    }),
  );
  await screen.findByRole("button", {
    name: "Not monitored. Start monitoring this title",
  });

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
  expect(
    screen.getByText("Not monitored", { selector: ".wkf-head" }),
  ).toBeTruthy();
});

test("Search automatically on an episode and Search now on the title skip the backoff", async () => {
  const { writes } = await open(house(), (url, init) =>
    init.method === "POST" && url.pathname.endsWith("/search")
      ? json(house({ historySummary: "Searching now." }))
      : undefined,
  );

  fireEvent.click(
    screen.getByRole("button", { name: "Search automatically for Big Baby" }),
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
const step = (name: string) =>
  within(flow())
    .getAllByRole("listitem")
    .find((li) =>
      li.querySelector(".wkf-label")!.textContent!.startsWith(name),
    )!;

test("a wanted movie's workflow says when it searches next, the facts line keeps only year and kind, and Search now starts a search the page follows", async () => {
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
  expect(
    within(flow()).getByText("Next search in 2h", { selector: ".wkf-head" }),
  ).toBeTruthy();
  expect(step("Search").getAttribute("aria-current")).toBe("step");
  expect(step("Search").getAttribute("data-status")).toBe("now");
  const search = screen.getByRole("button", { name: "Search now" });
  expect(search.getAttribute("aria-disabled")).toBe("false");
  expect(screen.getAllByRole("button", { name: "Search now" })).toHaveLength(1);

  fireEvent.click(search);
  expect(await screen.findByText("Searching for “Dune” now.")).toBeTruthy();
  await within(flow()).findByText("Searching AIOStreams", {
    selector: ".wkf-head",
  });
  expect(step("Search").getAttribute("data-status")).toBe("live");
  expect(writes.map((w) => `${w.method} ${w.path}`)).toEqual([
    "POST /api/titles/movie-1/search",
  ]);
  const button = screen.getByRole("button", { name: "Search now" });
  expect(button.getAttribute("aria-disabled")).toBe("true");
  fireEvent.click(button);
  expect(writes).toHaveLength(1);
});

test("a series' workflow follows the episode marquee is working on, else the next one it still wants", async () => {
  const base = house();
  const eps = (states: string[]) => [
    {
      ...base.seasons[1],
      episodes: base.seasons[1].episodes.map((e, i) =>
        i < states.length
          ? { ...e, monitored: true, state: states[i] as never }
          : e,
      ),
    },
  ];
  await open(house());
  expect(flow().getAttribute("aria-label")).toBe(
    "Progress of S04E03 You Don't Want to Know",
  );
  expect(step("Download").getAttribute("data-status")).toBe("live");
  cleanup();

  await open(
    house({
      seasons: eps(["downloaded", "not_found", "downloaded", "downloaded"]),
    }),
  );
  expect(flow().getAttribute("aria-label")).toBe("Progress of S04E02 Big Baby");
  expect(
    within(flow()).getByText("Nothing found · next try in 6h", {
      selector: ".wkf-head",
    }),
  ).toBeTruthy();
  expect(step("Search").getAttribute("data-status")).toBe("failed");
  cleanup();

  await open(house({ seasons: eps(["downloaded", "searching"]) }));
  expect(flow().getAttribute("aria-label")).toBe("Progress of S04E02 Big Baby");
  expect(step("Search").getAttribute("data-status")).toBe("live");
});

test("the episode that is downloading cannot be searched, and an unaired one has no search at all", async () => {
  await open(house());
  expect(
    screen
      .getByRole("button", { name: "Downloading now You Don't Want to Know" })
      .getAttribute("aria-disabled"),
  ).toBe("true");
  expect(
    screen.queryByRole("button", {
      name: /Search automatically for Next Week/,
    }),
  ).toBeNull();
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

  expect(await screen.findByText("Downloading 61%")).toBeTruthy();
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

  expect(await screen.findByText("Caching 42%")).toBeTruthy();
  expect(screen.queryByText("Downloading 42%")).toBeNull();
  expect(
    screen
      .getByRole("button", { name: /^Caching now / })
      .getAttribute("aria-disabled"),
  ).toBe("true");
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

test("a movie has releases, shown on Choose a release yourself, and no seasons", async () => {
  await open(dune(), undefined, aboutOf());
  expect(screen.queryByRole("heading", { name: "Releases" })).toBeNull();
  fireEvent.click(
    screen.getByRole("button", {
      name: /^Choose (a release yourself|another release)$/,
    }),
  );
  expect(screen.getByRole("heading", { name: "Releases" })).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "Episodes" })).toBeNull();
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
  expect(screen.getByRole("button", { name: "Add & monitor" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Remove…" })).toBeNull();
});

test("an unknown title says so and offers to try again", async () => {
  setupApp(() => json({ error: "no such title" }, 404), "#/title/series-9");
  expect((await screen.findByRole("alert")).textContent).toContain(
    "no such title",
  );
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
  await screen.findByText(/has nothing for/);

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
  await screen.findByText(/has nothing for/);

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
  await screen.findByText(/has nothing for/);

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

test("History is closed until opened, and its progress and next try sit inside it, not beside the heading", async () => {
  await open(house());
  const toggle = screen.getByRole("button", { name: "History" });

  expect(
    screen.getByRole("heading", { name: "History", level: 2 }).contains(toggle),
  ).toBe(true);
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  expect(screen.queryByRole("list", { name: "History" })).toBeNull();
  expect(
    screen.queryByRole("img", { name: "2 of 5 aired episodes downloaded" }),
  ).toBeNull();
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
  expect(
    screen.getByRole("img", { name: "2 of 5 aired episodes downloaded" })
      .textContent,
  ).toBe("2 of 5downloaded");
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
  expect(within(rows[0]).getByText("Stalled.", { selector: "b" })).toBeTruthy();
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

test("opening a movie keeps focus on Back instead of jumping to the release choice", async () => {
  await open(dune());
  expect(
    screen.getByRole("button", {
      name: /^Choose (a release yourself|another release)$/,
    }),
  ).toBeTruthy();
  expect(document.activeElement).toBe(
    screen.getByRole("button", { name: "Back" }),
  );
});

test("Season and History folds use the shared trailing rotating chevron", async () => {
  await open(house());

  const seasonBtn = screen.getByRole("button", { name: /Season 4/ });
  expect(seasonBtn.querySelector(".fold-chev")?.getAttribute("data-open")).toBe(
    "true",
  );

  const histBtn = screen.getByRole("button", { name: "History" });
  expect(histBtn.querySelector(".fold-chev")?.getAttribute("data-open")).toBe(
    "false",
  );
  fireEvent.click(histBtn);
  expect(histBtn.querySelector(".fold-chev")?.getAttribute("data-open")).toBe(
    "true",
  );
});

test("the '?' beside 'next try' explains the attempts on hover, focus or tap, and Esc closes only it", async () => {
  await open(house());
  fireEvent.click(screen.getByRole("button", { name: "History" }));
  const info = screen.getByRole("button", { name: "About these attempts" });
  const tip = screen.getByRole("tooltip", { hidden: true });

  expect(info.getAttribute("aria-expanded")).toBe("false");
  expect(tip.hasAttribute("data-open")).toBe(false);
  expect(tip.textContent).toContain(
    "Tried 3 releases, 1 stalled, 2 fake, retrying in 6h.",
  );
  expect(tip.textContent).toContain("Stalled, ");
  expect(tip.textContent).toContain("Fake file, ");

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

test("Remove from marquee is a row at the foot that says what happens, and asks before it does anything", async () => {
  const { writes } = await open(house(), (url, init) =>
    init.method === "DELETE" && url.pathname === "/api/titles/series-2"
      ? new Response(null, { status: 204 })
      : undefined,
  );
  const group = screen.getByRole("group", { name: "Remove from marquee" });

  expect(
    within(group).getByText(
      "marquee stops searching for it. The files on disk stay.",
    ),
  ).toBeTruthy();
  fireEvent.click(within(group).getByRole("button", { name: "Remove…" }));

  const keep = within(group).getByRole("button", { name: "Keep it" });
  expect(document.activeElement).toBe(keep);
  expect(writes).toEqual([]);
  expect(within(group).getByText("Remove “House”?")).toBeTruthy();

  fireEvent.click(keep);
  expect(within(group).getByRole("button", { name: "Remove…" })).toBeTruthy();
  expect(document.activeElement).toBe(
    within(group).getByRole("button", { name: "Remove…" }),
  );
  expect(writes).toEqual([]);
});

test("Esc cancels the remove question and does not leave the page; Enter on the focused 'Keep it' removes nothing", async () => {
  const { writes } = await open(house());
  const group = screen.getByRole("group", { name: "Remove from marquee" });
  fireEvent.click(within(group).getByRole("button", { name: "Remove…" }));

  fireEvent.keyDown(within(group).getByRole("button", { name: "Keep it" }), {
    key: "Escape",
  });

  expect(within(group).getByRole("button", { name: "Remove…" })).toBeTruthy();
  expect(window.location.hash).toBe("#/title/series-2");
  fireEvent.click(within(group).getByRole("button", { name: "Remove…" }));
  fireEvent.click(document.activeElement as HTMLElement);
  expect(writes).toEqual([]);
  expect(within(group).getByRole("button", { name: "Remove…" })).toBeTruthy();
});

test("confirming removes the title, goes back to the grid and says the files stay", async () => {
  const { writes } = await open(house(), (url, init) =>
    init.method === "DELETE" && url.pathname === "/api/titles/series-2"
      ? new Response(null, { status: 204 })
      : undefined,
  );
  const group = screen.getByRole("group", { name: "Remove from marquee" });
  fireEvent.click(within(group).getByRole("button", { name: "Remove…" }));

  fireEvent.click(
    within(group).getByRole("button", { name: "Yes, remove “House”" }),
  );

  await waitFor(() => expect(window.location.hash).toBe("#/grid"));
  expect(writes).toEqual([
    { method: "DELETE", path: "/api/titles/series-2", body: undefined },
  ]);
  expect((await screen.findByRole("status")).textContent).toBe(
    "Removed “House” from marquee. Its files are still on disk.",
  );
});

test("a failed removal is said in words and the title stays", async () => {
  await open(house(), (_url, init) =>
    init.method === "DELETE"
      ? json({ error: "that title is not in the library" }, 404)
      : undefined,
  );
  const group = screen.getByRole("group", { name: "Remove from marquee" });
  fireEvent.click(within(group).getByRole("button", { name: "Remove…" }));
  fireEvent.click(
    within(group).getByRole("button", { name: "Yes, remove “House”" }),
  );

  expect((await screen.findByRole("alert")).textContent).toContain(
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

  expect((await screen.findByRole("status")).textContent).toBe(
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

  expect((await screen.findByRole("alert")).textContent).toContain(
    "unknown profile",
  );
  expect((await profilePicker()).value).toBe("everything");
  expect(screen.queryByRole("status")).toBeNull();
});

test("without profiles from the API the screen has no picker", async () => {
  await open(dune());
  await screen.findByRole("button", { name: "Search now" });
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
  expect(button.getAttribute("aria-expanded")).toBe("true");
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

test("a movie not in the library shows its Releases section and asks AIOStreams only after one Search releases click", async () => {
  const { calls } = await open(unadded(dune()), undefined, aboutOf());
  const search = await screen.findByRole("button", { name: "Search releases" });
  const asked = () => calls.filter((u) => /releases/.test(u.pathname)).length;
  expect(screen.queryByRole("heading", { name: "Releases" })).toBeNull();
  expect(search.closest(".ts-fold-panel")).toBeTruthy();
  expect(asked()).toBe(0);

  fireEvent.click(search);
  const heading = screen.getByRole("heading", { name: "Releases" });
  expect(document.activeElement).toBe(heading);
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

test("More folds the library title's other actions, and Esc closes it and stays on the page", async () => {
  await open(house());
  const more = screen.getByRole("button", { name: "More actions" });
  const panel = document.getElementById(more.getAttribute("aria-controls")!)!;
  expect(within(panel).getByRole("button", { name: "Rescan" })).toBeTruthy();
  expect(
    within(panel).getByRole("button", {
      name: "Monitored. Stop monitoring this title",
    }),
  ).toBeTruthy();

  fireEvent.click(more);
  expect(more.getAttribute("aria-expanded")).toBe("true");
  fireEvent.keyDown(within(panel).getByRole("button", { name: "Rescan" }), {
    key: "Escape",
  });
  expect(more.getAttribute("aria-expanded")).toBe("false");
  expect(document.activeElement).toBe(more);
  expect(window.location.hash).toBe("#/title/series-2");
});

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
            "Would grab Dune.2021.2160p.WEB-DL (dry-run, nothing was downloaded).",
          retryable: false,
        },
      ],
    }),
  );
  expect(
    within(flow()).getByText("Dry run · nothing downloaded", {
      selector: ".wkf-head",
    }),
  ).toBeTruthy();
  fireEvent.click(within(flow()).getByRole("button", { name: "Show details" }));
  expect(
    within(flow()).getByText("Dune.2021.2160p.WEB-DL", {
      selector: ".wkf-name",
    }),
  ).toBeTruthy();
  expect(step("Download").getAttribute("data-status")).toBe("skipped");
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
  await within(flow()).findByText("Downloading · 40%", {
    selector: ".wkf-head",
  });
  fireEvent.click(within(flow()).getByRole("button", { name: "Show details" }));
  await within(flow()).findByText("Dune.2021.1080p.BluRay-GRP", {
    selector: ".wkf-name",
  });
  expect(
    within(flow())
      .getByRole("progressbar", { name: "Downloading" })
      .getAttribute("aria-valuenow"),
  ).toBe("40");
  expect(within(flow()).getByText("4 GB of 10 GB")).toBeTruthy();
  expect(calls.some((u) => u.pathname.endsWith("/releases"))).toBe(false);
});

test("a title not in the library has no workflow", async () => {
  await open(unadded(dune()));
  expect(screen.queryByRole("region", { name: /^Progress of / })).toBeNull();
});
