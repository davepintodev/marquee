import { queued, rels } from "../src/fixtures";
import { quietStream, reshape } from "./reshape";
import { expect, go, test, type Locator, type Page } from "./fixtures";

const about = (id: string) => new RegExp(`/api/titles/${id}/about$`);
const title = (id: string) => new RegExp(`/api/titles/${id}$`);

const GB = 1024 ** 3;
// Other specs pause, cancel and retry the fake's downloads; each test here
// draws its title's queue itself so it holds still.
async function moving(
  page: Page,
  id: string,
  name: string,
  badge: Record<string, unknown>,
  over: Record<string, unknown> = {},
) {
  await quietStream(page);
  let dl = {
    id: "dl-own",
    titleId: id,
    titleName: name,
    releaseName: `${name.replace(/ /g, ".")}.2160p.WEB-DL`,
    state: "downloading",
    percent: 40,
    bytesDone: 4 * GB,
    bytesTotal: 10 * GB,
    stalled: false,
    bytesPerSecond: 0,
    ...over,
  };
  await reshape(page, title(id), (t) => ({ ...t, badge }));
  await page.route(/\/api\/downloads$/, (r) =>
    r.request().method() === "GET"
      ? r.fulfill({ json: { paused: false, downloads: [dl] } })
      : r.fallback(),
  );
  await page.route(
    new RegExp(`/api/titles/${id}/downloads/(pause|resume)$`),
    (r) => {
      const pause = r.request().url().endsWith("/pause");
      dl = { ...dl, state: pause ? "paused" : "downloading" };
      return r.fulfill({ json: { downloads: [dl] } });
    },
  );
}

async function open(page: Page, id: string) {
  await go(page, `#/title/${id}`);
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { level: 1 })).toBeVisible();
  return main;
}

test("with TMDB's score alone there is one mark, and with none no Scores list", async ({
  page,
}) => {
  await reshape(page, about("series-1408"), (a) => ({
    ...a,
    ratings: [{ source: "tmdb", score: 8.2, scale: 10, votes: 10 }],
  }));
  let main = await open(page, "series-1408");
  await expect(
    main.getByRole("list", { name: "Scores" }).getByRole("listitem"),
  ).toHaveCount(1);

  await page.unroute(about("series-1408"));
  await reshape(page, about("series-1408"), (a) => ({ ...a, ratings: [] }));
  main = await open(page, "series-1408");
  await expect(main.getByRole("heading", { name: "Cast" })).toBeVisible();
  await expect(main.getByRole("list", { name: "Scores" })).toHaveCount(0);
});

test("a similar title with no year shows no 0, a broken cast photo shows initials, and the cast is one keyboard row", async ({
  page,
  errors,
}) => {
  errors.allow(404, /\/api\/images\/profile\/broken$/);
  await page.route(/\/api\/images\/profile\/broken$/, (r) =>
    r.fulfill({ status: 404, body: "" }),
  );
  await reshape(page, about("series-1408"), (a) => {
    const similar = a.similar as Record<string, unknown>[];
    const cast = a.cast as Record<string, unknown>[];
    return {
      ...a,
      similar: [{ ...similar[0], title: "Marley", year: 0 }],
      cast: [
        { ...cast[0], profilePath: "/api/images/profile/broken" },
        ...Array.from({ length: 14 }, (_, i) => ({
          personId: 9000 + i,
          name: `Actor ${i}`,
          character: "",
        })),
      ],
    };
  });
  const main = await open(page, "series-1408");
  const marley = main.getByRole("button", { name: "Marley", exact: true });
  await expect(marley).toBeVisible();
  await expect(marley).not.toContainText("0");

  const cast = main.getByRole("list", { name: "Cast" });
  await expect(cast.getByRole("listitem")).toHaveCount(15);
  await expect(cast).toHaveAttribute("tabindex", "0");
  await expect(cast.getByText("HL", { exact: true })).toBeVisible();
  await expect(main.getByRole("button", { name: /show all/i })).toHaveCount(0);
});

test("the season tabs name what they show and own the episode list; a season with nothing missing says so", async ({
  page,
}) => {
  const main = await open(page, "series-1408");
  const selected = main.getByRole("tab", { selected: true });
  const label = (await selected.getAttribute("aria-label"))!;
  expect(label.startsWith((await selected.textContent())!)).toBe(true);
  expect(label).toMatch(/, season \d+, \d+ of \d+ downloaded$/);
  const panel = main.getByRole("tabpanel");
  await expect(selected).toHaveAttribute(
    "aria-controls",
    (await panel.getAttribute("id"))!,
  );
  await expect(panel).toHaveAttribute(
    "aria-labelledby",
    (await selected.getAttribute("id"))!,
  );

  const full = main.getByRole("tab", { name: /, (\d+) of \1 downloaded$/ });
  await full.first().click();
  await main
    .getByRole("button", { name: "Only episodes not downloaded" })
    .click();
  await expect(main.getByText("Every episode is downloaded.")).toBeVisible();
});

test("the '?' beside next try explains the attempts; Esc closes it first, then the open row, and the page stays", async ({
  page,
}) => {
  const main = await open(page, "series-1408");
  const history = main.getByRole("button", { name: "History" });
  await expect(history.locator(".fold-chev")).toHaveAttribute(
    "data-open",
    "false",
  );
  await history.click();
  await expect(history.locator(".fold-chev")).toHaveAttribute(
    "data-open",
    "true",
  );
  const info = main.getByRole("button", { name: "About these attempts" });
  await expect(info).toHaveAttribute("aria-expanded", "false");
  await info.click();
  await expect(info).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("tooltip")).toContainText(/^Tried \d+ releases/);
  await page.keyboard.press("Escape");
  await expect(info).toHaveAttribute("aria-expanded", "false");
  await expect(page).toHaveURL(/#\/title\/series-1408$/);

  await info.click();
  await page.mouse.click(5, 300);
  await expect(info).toHaveAttribute("aria-expanded", "false");

  const row = main.getByRole("tabpanel").getByRole("button").first();
  await row.click();
  await expect(row).toHaveAttribute("aria-expanded", "true");
  await info.click();
  await page.keyboard.press("Escape");
  await expect(info).toHaveAttribute("aria-expanded", "false");
  await expect(row).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(row).toHaveAttribute("aria-expanded", "false");
  await expect(page).toHaveURL(/#\/title\/series-1408$/);
});

test("a failure in History is a bold reason with a dot and no pill, and only a retryable one has a quiet Retry", async ({
  page,
}) => {
  await reshape(page, title("series-1408"), (t) => ({
    ...t,
    history: [
      {
        id: "h-stuck",
        at: "2026-11-18T09:42:00Z",
        kind: "failed",
        titleId: "series-1408",
        titleName: "House",
        episode: "s04e02",
        message: "Stuck. No data for 1 minute; trying the next release.",
        reason: "stalled",
        retryable: true,
      },
      {
        id: "h-exe",
        at: "2026-11-18T08:15:00Z",
        kind: "failed",
        titleId: "series-1408",
        titleName: "House",
        episode: "s04e03",
        message: "Not a video. The release was a .exe file.",
        reason: "not_video",
        retryable: false,
      },
      {
        id: "h-ok",
        at: "2026-11-17T21:05:00Z",
        kind: "imported",
        titleId: "series-1408",
        titleName: "House",
        episode: "s04e01",
        message: "Imported House - S04E01.",
        retryable: false,
      },
    ],
  }));
  const main = await open(page, "series-1408");
  await main.getByRole("button", { name: "History" }).click();
  const rows = main
    .getByRole("list", { name: "History" })
    .getByRole("listitem");
  const failed = rows.and(page.locator("[data-failed=true]"));
  await expect(failed.first()).toBeVisible();
  await expect(failed.first().locator("b").first()).toBeVisible();
  await expect(failed.locator(".badge, .reason, .pill")).toHaveCount(0);
  const retry = main
    .getByRole("list", { name: "History" })
    .getByRole("button", {
      name: /^Retry /,
    });
  await expect(retry.first()).toHaveClass(/link-btn/);
  await expect(retry.first().locator("svg")).toHaveCount(0);
  expect(await retry.count()).toBeLessThan(await failed.count());
});

test("a title never tried has no next try and no '?', and its History says nothing has happened", async ({
  page,
}) => {
  await reshape(page, title("series-1408"), (t) => ({
    ...t,
    nextSearchAt: null,
    history: [],
    historySummary: "",
  }));
  const main = await open(page, "series-1408");
  await expect(
    main.getByRole("button", { name: "About these attempts" }),
  ).toHaveCount(0);
  await main.getByRole("button", { name: "History" }).click();
  await expect(main.getByText("Nothing has happened yet.")).toBeVisible();
});

test("a dry-run movie shows the release marquee would grab and that nothing was downloaded", async ({
  page,
}) => {
  await reshape(page, title("movie-335984"), (t) => ({
    ...t,
    history: [
      {
        id: "w1",
        at: "2026-11-18T11:00:00Z",
        kind: "would_grab",
        titleId: "movie-335984",
        titleName: "Blade Runner 2049",
        message:
          "Would download Blade.Runner.2049.2017.2160p.WEB-DL. Dry run is on, so nothing was.",
        retryable: false,
      },
    ],
  }));
  const main = await open(page, "movie-335984");
  await expect(main.getByText("Dry run: nothing downloaded")).toBeVisible();
  await expect(
    main
      .getByText("Would download Blade.Runner.2049.2017.2160p.WEB-DL")
      .first(),
  ).toBeVisible();
});

test("after the remove question closes, browser Back leaves the page", async ({
  page,
}) => {
  await go(page, "#/grid");
  await page.evaluate(() => (location.hash = "#/title/series-1408"));
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { name: "House" })).toBeVisible();
  const more = main.getByRole("button", { name: "More actions" });
  await more.click();
  await expect(more).toHaveAttribute("aria-expanded", "true");
  await main.getByRole("button", { name: "Remove…" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Cancel" })
    .click();
  await page.goBack();
  await expect(page).toHaveURL(/#\/grid$/);
  await expect(
    page.getByRole("heading", { name: "House", level: 1 }),
  ).toHaveCount(0);
});

test("browser Back closes the ⋯ menu, gives focus to More actions and keeps the page", async ({
  page,
}) => {
  await go(page, "#/grid");
  await page.evaluate(() => (location.hash = "#/title/series-1408"));
  const main = page.getByRole("main");
  const more = main.getByRole("button", { name: "More actions" });
  await more.click();
  await expect(more).toHaveAttribute("aria-expanded", "true");
  await page.goBack();
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await expect(more).toBeFocused();
  await expect(page).toHaveURL(/#\/title\/series-1408$/);
});

test("a title with no year shows just its kind in the facts line", async ({
  page,
}) => {
  await reshape(page, title("movie-687163"), (t) => ({ ...t, year: 0 }));
  let main = await open(page, "movie-687163");
  await expect(main.locator(".ts-facts")).toHaveText(/^Movie/);
  await page.unroute(title("movie-687163"));
  await reshape(page, title("series-1408"), (t) => ({ ...t, year: 0 }));
  main = await open(page, "series-1408");
  await expect(main.locator(".ts-facts")).toHaveText(/^Series · /);
});

test("a series has the Trailer button and dialog; a title without a trailer has neither button nor player", async ({
  page,
}) => {
  await reshape(page, about("series-1408"), (a) => ({
    ...a,
    trailerKey: "abc123",
  }));
  let main = await open(page, "series-1408");
  await main.getByRole("button", { name: "Trailer" }).click();
  await expect(
    page.getByRole("dialog", { name: "Trailer: House" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");

  for (const id of ["movie-687163", "movie-1233413"]) {
    await reshape(page, about(id), (a) => ({ ...a, trailerKey: null }));
    main = await open(page, id);
    await expect(main.getByRole("list", { name: "Scores" })).toBeVisible();
    await expect(main.getByRole("button", { name: /trailer/i })).toHaveCount(0);
  }
});

const actions = (main: Locator) =>
  main
    .locator(".ts-actions button:not(.ts-fold-panel button)")
    .evaluateAll((bs) =>
      bs
        .filter((b) => !b.closest(".ts-fold-panel"))
        .map((b) => b.getAttribute("aria-label") ?? b.textContent)
        .filter((name) => name !== "Trailer"),
    );

test("a monitored title with no badge leads with Search now; an unmonitored one leads with Monitor and monitors on the press", async ({
  page,
}) => {
  await reshape(page, title("movie-335984"), (t) => ({
    ...t,
    badge: { state: "missing", label: "Not monitored" },
  }));
  let main = await open(page, "movie-335984");
  await expect
    .poll(() => actions(main))
    .toEqual(["Search now", "Monitored", "More actions"]);

  main = await open(page, "movie-27205");
  await expect.poll(() => actions(main)).toEqual(["Monitor", "More actions"]);
  await main.getByRole("button", { name: "Monitor", exact: true }).click();
  const toggle = main.getByRole("button", { name: "Monitored" });
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await toggle.click();
  await expect(
    main.getByRole("button", { name: "Monitor", exact: true }),
  ).toBeVisible();
});

test("a stalled download leads with Try another and says on its row that no data came", async ({
  page,
}) => {
  await moving(
    page,
    "movie-329865",
    "Arrival",
    { state: "stalled", label: "Stuck", percent: 40 },
    { stalled: true },
  );
  const main = await open(page, "movie-329865");
  await expect.poll(async () => (await actions(main))[0]).toBe("Try another");
  const progress = main.getByRole("region", { name: "Progress of Arrival" });
  await expect(main.getByText("No data from this release")).toBeVisible();
  await expect(
    progress.getByRole("button", { name: "Try another" }),
  ).toBeVisible();
});

test("a downloading movie names its release, shows its progress, leads with Pause and Resume, and Cancel download is in its menu only", async ({
  page,
}) => {
  await moving(page, "movie-157336", "Interstellar", {
    state: "downloading",
    label: "Downloading 40%",
    percent: 40,
  });
  let main = await open(page, "movie-157336");
  const progress = main.getByRole("region", {
    name: "Progress of Interstellar",
  });
  await expect(progress.getByText(/^Interstellar\./)).toBeVisible();
  await expect(
    main.getByRole("progressbar", { name: "Download" }),
  ).toHaveAttribute("aria-valuenow", /^\d+$/);
  await main.getByRole("button", { name: "Pause", exact: true }).click();
  await main.getByRole("button", { name: "Resume", exact: true }).click();
  await expect(
    main.getByRole("button", { name: "Pause", exact: true }),
  ).toBeVisible();
  await main.getByRole("button", { name: "More actions" }).click();
  await expect(
    main.getByRole("button", { name: "Cancel download" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");

  main = await open(page, "movie-687163");
  await main.getByRole("button", { name: "More actions" }).click();
  await expect(
    main.getByRole("button", { name: "Cancel download" }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");

  main = await open(page, "movie-1233413");
  await expect(
    main.getByRole("button", { name: "Add", exact: true }),
  ).toBeVisible();
  await expect(main.getByRole("region", { name: /^Progress of / })).toHaveCount(
    0,
  );
});

const steps = (main: Locator) =>
  main
    .getByRole("region", { name: /^Progress of / })
    .getByRole("list", { name: "Steps" })
    .getByRole("listitem");

test("a running download names every step and where it is among them", async ({
  page,
}) => {
  await moving(page, "movie-157336", "Interstellar", {
    state: "downloading",
    label: "Downloading 40%",
    percent: 40,
  });
  const main = await open(page, "movie-157336");
  await expect(steps(main).locator(".wkf-label")).toHaveText([
    /^Search, done · /,
    /^Release, done · /,
    "Download, in progress",
    "Library, not yet",
  ]);
});

test("each step is a button named for what happened there: a tap opens its tip, Esc or blur puts it away, a second Esc leaves the page", async ({
  page,
}) => {
  await moving(page, "movie-157336", "Interstellar", {
    state: "downloading",
    label: "Downloading 40%",
    percent: 40,
  });
  const main = await open(page, "movie-157336");
  const dot = main
    .getByRole("region", { name: /^Progress of / })
    .getByRole("button", { name: /^Search, done · / });
  const tip = page.locator(".tip:not([hidden])");
  await dot.click();
  await expect(tip).toHaveText(/^Search · /);
  await page.keyboard.press("Escape");
  await expect(tip).toHaveCount(0);
  await expect(page).toHaveURL(/#\/title\/movie-157336$/);

  await dot.click();
  await expect(tip).toHaveCount(1);
  await main.getByRole("heading", { level: 1 }).click();
  await expect(tip).toHaveCount(0);

  await dot.focus();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(page).not.toHaveURL(/#\/title\//);
});

test("a title that is not moving shows no steps", async ({ page }) => {
  const main = await open(page, "movie-27205");
  await expect(
    main.getByRole("button", { name: "More actions" }),
  ).toBeVisible();
  await expect(main.getByRole("list", { name: "Steps" })).toHaveCount(0);
});

test("a title opened while its download is paused leads with Resume and reads Paused", async ({
  page,
}) => {
  await moving(
    page,
    "movie-157336",
    "Interstellar",
    { state: "downloading", label: "Downloading 40%", percent: 40 },
    { state: "paused" },
  );
  const main = await open(page, "movie-157336");
  await expect(
    main.getByRole("button", { name: "Resume", exact: true }),
  ).toBeVisible();
  await expect(
    main.getByRole("button", { name: /^Interstellar, Paused at 40%/ }),
  ).toBeVisible();
  const progress = main.getByRole("region", { name: /^Progress of / });
  await expect(progress.locator("[aria-live]")).toHaveText("Paused");
  await expect(progress.getByText(/Downloading/)).toHaveCount(0);
});

test("a Resume the server leaves paused (Pause all is on) keeps Resume and the row's Paused in step", async ({
  page,
}) => {
  await moving(
    page,
    "movie-157336",
    "Interstellar",
    { state: "downloading", label: "Downloading 40%", percent: 40 },
    { state: "paused" },
  );
  await page.route(/\/api\/titles\/movie-157336\/downloads\/resume$/, (r) =>
    r.fulfill({
      json: {
        downloads: [
          {
            id: "dl-own",
            titleId: "movie-157336",
            titleName: "Interstellar",
            releaseName: "Interstellar.2160p.WEB-DL",
            state: "paused",
            percent: 40,
            bytesDone: 4 * GB,
            bytesTotal: 10 * GB,
            stalled: false,
            bytesPerSecond: 0,
          },
        ],
      },
    }),
  );
  const main = await open(page, "movie-157336");
  const resume = main.getByRole("button", { name: "Resume", exact: true });
  await resume.click();
  await expect(resume).toHaveAttribute("aria-busy", "false");
  await expect(
    main.getByRole("button", { name: "Pause", exact: true }),
  ).toHaveCount(0);
  await expect(
    main.getByRole("button", { name: /^Interstellar, Paused at 40%/ }),
  ).toBeVisible();
});

type Ep = Record<string, unknown>;

// House's season 4 with the named episodes set to a state, and a queue the
// test writes, so nothing else moves them.
async function season(page: Page, over: Record<string, Ep>, downloads: Ep[]) {
  await quietStream(page);
  await reshape(page, title("series-1408"), (t) => {
    for (const s of t.seasons as { number: number; episodes: Ep[] }[])
      if (s.number === 4)
        s.episodes = s.episodes.map((e) => ({
          ...e,
          ...over[e.id as string],
        }));
    return t;
  });
  await page.route(/\/api\/downloads$/, (r) =>
    r.request().method() === "GET"
      ? r.fulfill({ json: { paused: false, downloads } })
      : r.fallback(),
  );
  return open(page, "series-1408");
}

const episodeDl = (episode: string, over: Ep = {}): Ep => ({
  id: `dl-${episode}`,
  titleId: "series-1408",
  titleName: "House",
  episode,
  releaseName: `House.${episode.toUpperCase()}-GRP`,
  state: "downloading",
  percent: 40,
  bytesDone: 4 * GB,
  bytesTotal: 10 * GB,
  stalled: false,
  bytesPerSecond: 1024 ** 2,
  ...over,
});
const inFlight = (percent = 40): Ep => ({ state: "downloading", percent });
const episodes = (main: Locator) =>
  main.getByRole("region", { name: "Episodes" });

test("only an episode that is moving carries the steps, under its own row", async ({
  page,
}) => {
  const main = await season(page, { s04e03: inFlight(), s04e04: inFlight() }, [
    episodeDl("s04e03"),
    episodeDl("s04e04"),
  ]);
  const flows = main.getByRole("region", { name: /^Progress of / });
  await expect(flows).toHaveCount(2);
  expect(
    await flows.evaluateAll((r) => r.map((e) => e.getAttribute("aria-label"))),
  ).toEqual([
    "Progress of S04E03 You Don't Want to Know",
    "Progress of S04E04 Sex Kills",
  ]);
  await expect(
    flows
      .first()
      .getByRole("listitem")
      .filter({ hasText: /^Download/ }),
  ).toHaveAttribute("data-status", "live");
});

test("every episode a multi-episode file covers shows its download, and the stalled ones can try another", async ({
  page,
}) => {
  const cancels: string[] = [];
  await page.route(/\/api\/downloads\/[^/]+\/cancel$/, (r) => {
    cancels.push(new URL(r.request().url()).pathname);
    return r.fulfill({ status: 204 });
  });
  const stalled = { state: "stalled" };
  const main = await season(page, { s04e02: stalled, s04e03: stalled }, [
    episodeDl("s04e02", {
      covers: ["s04e02", "s04e03"],
      stalled: true,
      bytesPerSecond: 0,
    }),
  ]);
  for (const code of ["S04E02", "S04E03"]) {
    const flow = episodes(main).getByRole("region", {
      name: new RegExp(`^Progress of ${code} `),
    });
    await expect(flow.locator(".fr-release")).toHaveText("House.S04E02-GRP");
    await expect(flow.getByText(/4 of 10 GB/)).toBeVisible();
  }
  await episodes(main)
    .getByRole("region", { name: /^Progress of S04E03 / })
    .getByRole("button", { name: "Try another" })
    .click();
  await expect.poll(() => cancels).toEqual(["/api/downloads/dl-s04e02/cancel"]);
});

test("a paused episode reads paused and its downloading neighbour does not", async ({
  page,
}) => {
  const main = await season(
    page,
    { s04e02: inFlight(30), s04e03: inFlight(60) },
    [
      episodeDl("s04e02", { state: "paused", percent: 30, bytesPerSecond: 0 }),
      episodeDl("s04e03", { percent: 60 }),
    ],
  );
  await expect(episodes(main).getByText("Paused at 30%")).toBeVisible();
  await expect(episodes(main).getByText("Downloading 60%")).toBeVisible();
  const bars = episodes(main).getByRole("progressbar", { name: "Download" });
  await expect(bars).toHaveCount(2);
  expect(
    await bars.evaluateAll((b) =>
      b.map((e) => e.closest(".fr-bar")?.getAttribute("data-paused") ?? null),
    ),
  ).toEqual(["true", null]);
});

test("a replacement in flight over a file on disk is grabbed as a replacement, which the API demands", async ({
  page,
}) => {
  await moving(page, "movie-687163", "Project Hail Mary", {
    state: "downloading",
    label: "Downloading 50%",
    percent: 50,
  });
  await page.route(/\/releases$/, (r) => r.fulfill({ json: rels }));
  const grabs: unknown[] = [];
  await page.route(/\/releases\/[^/]+\/grab$/, (r) => {
    grabs.push(r.request().postDataJSON());
    return r.fulfill({
      status: 202,
      json: queued({ titleId: "movie-687163" }),
    });
  });
  const main = await open(page, "movie-687163");
  await expect(
    main.getByRole("region", { name: "Progress of Project Hail Mary" }),
  ).toBeVisible();
  await main.getByRole("button", { name: /\. Releases$/ }).click();
  await main.getByRole("button", { name: "Choose release" }).click();
  await main
    .getByRole("button", { name: "Replace file Dune.2021.2160p.WEB-DL" })
    .click();
  await expect.poll(() => grabs).toEqual([{ replace: true }]);
  await expect(main.getByText("Queued", { exact: true })).toBeVisible();
});
