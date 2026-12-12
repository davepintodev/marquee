import { serveQueue, type Queue } from "./reshape";
import { expect, go, test, type Page } from "./fixtures";

const GB = 1024 ** 3;
const episode = (n: number, over: Record<string, unknown> = {}) => ({
  id: `dl-${n}`,
  titleId: "series-1668",
  titleName: "Friends",
  episode: `s01e${String(n).padStart(2, "0")}`,
  releaseName: `Friends.S01E${String(n).padStart(2, "0")}.1080p`,
  state: "queued",
  percent: 0,
  bytesDone: 0,
  bytesTotal: Math.round(3.6 * GB),
  stalled: false,
  bytesPerSecond: 0,
  ...over,
});
const running = (n: number, percent: number, over = {}) =>
  episode(n, {
    state: "downloading",
    percent,
    bytesDone: Math.round((3.6 * GB * percent) / 100),
    bytesPerSecond: 48 * 1024 ** 2,
    ...over,
  });
const movie = (over: Record<string, unknown>) => ({
  id: "dl-dune",
  titleId: "movie-693134",
  titleName: "Dune",
  releaseName: "Dune.2021.2160p",
  state: "downloading",
  percent: 43,
  bytesDone: 4 * GB,
  bytesTotal: 9 * GB,
  stalled: false,
  bytesPerSecond: 0,
  ...over,
});
const lib = (over: Record<string, unknown>) => ({
  tmdbId: 1,
  kind: "movie",
  year: 2020,
  overview: "",
  posterPath: "",
  backdropPath: "",
  inLibrary: true,
  ...over,
});
const failed = {
  id: "h-stalled",
  at: "2026-11-18T09:42:00Z",
  kind: "failed",
  titleId: "movie-329865",
  titleName: "Arrival",
  message:
    "Arrival.2016.1080p.BluRay stalled: no data for 1 minute. Blocklisted; trying the next release.",
  reason: "stalled",
  retryable: true,
};
const notVideo = {
  id: "h-fake",
  at: "2026-11-18T08:15:00Z",
  kind: "failed",
  titleId: "movie-335984",
  titleName: "Blade Runner 2049",
  message: "The release was a .exe file, not a video. Dropped before download.",
  reason: "not_video",
  retryable: false,
};
const imported = {
  id: "h-imported",
  at: "2026-11-17T21:05:00Z",
  kind: "imported",
  titleId: "series-1408",
  titleName: "House",
  episode: "s04e01",
  message: "Imported House - S04E01 - Alone [Bluray-1080p].",
  retryable: false,
};

const friends = (page: Page) =>
  page.locator("li", {
    has: page.getByRole("heading", { level: 3, name: "Friends" }),
  });
const rowOf = (page: Page, code: string) =>
  page
    .getByRole("list", { name: "Friends downloads" })
    .getByRole("listitem")
    .filter({ hasText: code });
const activity = (page: Page) =>
  page.getByRole("heading", { level: 1, name: "Activity" });

test("a row with no speed shows no time left; a verifying or importing row offers no buttons", async ({
  page,
}) => {
  await serveQueue(page, {
    downloads: [
      running(1, 50, { bytesPerSecond: 0 }),
      episode(2, { state: "verifying", percent: 100 }),
      episode(3, { state: "importing", percent: 100 }),
      running(4, 5),
    ],
  });
  await go(page, "#/activity");
  await page.getByRole("button", { name: "4 episodes of Friends" }).click();
  await expect(rowOf(page, "S01E01")).toContainText("1.8 of 3.6 GB");
  await expect(rowOf(page, "S01E01")).not.toContainText(/left|\/s/);
  await expect(rowOf(page, "S01E02").getByRole("button")).toHaveCount(0);
  await expect(rowOf(page, "S01E03").getByRole("button")).toHaveCount(0);
  await expect(rowOf(page, "S01E04").getByRole("button")).toHaveCount(2);
});

test("a movie's buttons are named for it, and a group with one paused episode offers Pause all and Resume", async ({
  page,
}) => {
  await serveQueue(page, {
    downloads: [
      movie({}),
      running(1, 86),
      episode(3, { state: "paused", percent: 40 }),
      episode(4),
    ],
  });
  await go(page, "#/activity");
  await expect(page.getByRole("button", { name: "Pause Dune" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancel Dune" })).toBeVisible();
  await expect(
    page.getByRole("button", { name: /all downloads of Dune/ }),
  ).toHaveCount(0);
  await expect(
    friends(page).getByRole("button", {
      name: "Pause all downloads of Friends",
    }),
  ).toBeVisible();
  await expect(
    friends(page).getByRole("button", { name: "Resume downloads of Friends" }),
  ).toBeVisible();
});

test("with nothing downloading the switch stays while downloads are paused", async ({
  page,
}) => {
  await serveQueue(page, { downloads: [], paused: true });
  await go(page, "#/activity");
  await expect(
    page.getByRole("button", { name: "Resume all downloads" }),
  ).toBeVisible();
  await expect(page.getByText("Nothing is downloading.")).toBeVisible();
});

test("a title waiting on its own episodes folds into its group, a title that only waits keeps one compact row, and queued-only waits as one row", async ({
  page,
}) => {
  await serveQueue(page, {
    downloads: [running(1, 50), episode(2)],
    titles: [
      lib({
        id: "series-1668",
        kind: "series",
        title: "Friends",
        searchingEpisodes: ["s02e01", "s02e02"],
        badge: { state: "wanted", label: "Wanted" },
      }),
      lib({
        id: "series-1408",
        kind: "series",
        title: "House",
        searchingEpisodes: ["s04e02"],
        badge: { state: "not_found", label: "Not found" },
      }),
    ],
  });
  await go(page, "#/activity");
  await expect(friends(page).getByText("S01E01 50% · 3 queued")).toBeVisible();
  const queue = page
    .getByRole("region", { name: "Up next" })
    .getByRole("listitem");
  await expect(queue).toHaveCount(1);
  await expect(queue.getByRole("link", { name: "House" })).toBeVisible();
  await expect(queue.getByText("Not found · S04E02")).toBeVisible();
});

test("a title with only queued episodes waits as one compact row that can still be paused or cancelled", async ({
  page,
}) => {
  await serveQueue(page, { downloads: [episode(1), episode(2)] });
  await go(page, "#/activity");
  const queue = page.getByRole("region", { name: "Up next" });
  await expect(queue.getByText("2 queued")).toBeVisible();
  await expect(
    queue.getByRole("button", { name: "Pause all downloads of Friends" }),
  ).toBeVisible();
  await expect(
    queue.getByRole("button", { name: "Cancel all downloads of Friends" }),
  ).toBeVisible();
  await expect(page.getByText("Nothing is downloading.")).toBeVisible();
});

test("Esc closes an open Cancel question first, from its button or another row, and only then the page", async ({
  page,
}) => {
  await serveQueue(page, {
    downloads: [
      running(1, 86),
      running(2, 82),
      ...Array.from({ length: 22 }, (_, i) => episode(i + 3)),
      movie({}),
    ],
  });
  await go(page, "#/activity");
  const trigger = friends(page).getByRole("button", {
    name: "Cancel all downloads of Friends",
  });
  await trigger.click();
  await expect(
    friends(page).getByRole("group", {
      name: "Cancel all downloads of Friends",
    }),
  ).toBeVisible();
  await trigger.focus();
  await page.keyboard.press("Escape");
  await expect(friends(page).getByRole("group")).toHaveCount(0);
  await expect(activity(page)).toBeVisible();
  await expect(trigger).toBeFocused();

  await page.getByRole("button", { name: "24 episodes of Friends" }).click();
  const cancel = rowOf(page, "S01E02").getByRole("button", {
    name: "Cancel S01E02 of Friends",
  });
  await cancel.click();
  await expect(rowOf(page, "S01E02").getByRole("group")).toBeVisible();
  await rowOf(page, "S01E01")
    .getByRole("button", { name: "Pause S01E01 of Friends" })
    .focus();
  await page.keyboard.press("Escape");
  await expect(rowOf(page, "S01E02").getByRole("group")).toHaveCount(0);
  await expect(activity(page)).toBeVisible();
  await expect(cancel).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(activity(page)).toHaveCount(0);
});

test("the summary counts paused downloads as paused, and with everything paused says so", async ({
  page,
}) => {
  const world: Queue = {
    downloads: [
      running(1, 86),
      running(2, 82),
      episode(3, { state: "paused", percent: 40 }),
      episode(4, { state: "paused", percent: 10 }),
      episode(5, { state: "paused" }),
      episode(6),
    ],
  };
  await serveQueue(page, world);
  await go(page, "#/activity");
  await expect(
    page.getByText("2 downloading · 3 paused · 1 queued"),
  ).toBeVisible();
  await expect(
    friends(page).getByText("S01E01 86% · S01E02 82% · 3 paused · 1 queued"),
  ).toBeVisible();

  world.downloads = [
    running(1, 86, { state: "paused" }),
    episode(2, { state: "paused", percent: 10 }),
    ...Array.from({ length: 3 }, (_, i) => episode(i + 3)),
  ];
  world.paused = true;
  await go(page, "#/activity");
  await expect(page.getByText("Downloads paused · 3 queued")).toBeVisible();
  await expect(page.getByText(/downloading ·/)).toHaveCount(0);
});

test("after a row is cancelled focus moves to the next row, or to the group's name after the last", async ({
  page,
}) => {
  const world = {
    downloads: [running(1, 50), running(2, 40), running(3, 30)],
  };
  await serveQueue(page, world);
  await page.route(/\/api\/downloads\/dl-\d\/cancel$/, (r) => {
    const id = /dl-\d/.exec(r.request().url())![0];
    world.downloads = world.downloads.filter((d) => d.id !== id);
    return r.fulfill({ status: 204 });
  });
  await go(page, "#/activity");
  await page.getByRole("button", { name: "3 episodes of Friends" }).click();
  for (const [code, next] of [
    ["S01E02", "Pause S01E03 of Friends"],
    ["S01E03", null],
  ] as const) {
    await rowOf(page, code)
      .getByRole("button", { name: `Cancel ${code} of Friends` })
      .click();
    await rowOf(page, code)
      .getByRole("button", { name: `Cancel download of ${code} of Friends` })
      .click();
    await expect(rowOf(page, code)).toHaveCount(0);
    if (next)
      await expect(page.getByRole("button", { name: next })).toBeFocused();
    else
      await expect(
        friends(page).getByRole("link", { name: "Friends" }),
      ).toBeFocused();
  }
});

test("a title both downloading and searching shows once, and the summary counts what runs, waits and failed", async ({
  page,
}) => {
  await serveQueue(page, {
    downloads: [
      movie({ titleName: "Dune: Part Two" }),
      movie({
        id: "dl-2",
        titleId: "movie-329865",
        titleName: "Arrival",
        stalled: true,
      }),
      episode(1, { titleId: "series-1408", titleName: "House" }),
    ],
    history: [failed, notVideo, imported],
    titles: [
      lib({
        id: "movie-693134",
        title: "Dune: Part Two",
        badge: { state: "searching", label: "Searching" },
      }),
      lib({
        id: "movie-157336",
        title: "Heat",
        badge: { state: "searching", label: "Searching" },
      }),
    ],
  });
  await go(page, "#/activity");
  await expect(
    page.getByText("2 downloading · 2 queued · 1 failed"),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Up next" }).getByText("Dune: Part Two"),
  ).toHaveCount(0);
});

test("with nothing going on Activity says so in one sentence", async ({
  page,
}) => {
  await serveQueue(page, { downloads: [] });
  await go(page, "#/activity");
  await expect(
    page.getByText(/Nothing yet\. Downloads and searches/),
  ).toBeVisible();
});

test("a retry that fails raises an error toast whose Try again retries", async ({
  page,
  errors,
}) => {
  await serveQueue(page, { downloads: [], history: [failed] });
  errors.allow(502, /\/retry$/);
  let attempts = 0;
  await page.route(/\/api\/history\/h-stalled\/retry$/, async (r) => {
    attempts += 1;
    if (attempts === 1)
      return r.fulfill({
        status: 502,
        json: { error: "AIOStreams did not answer" },
      });
    const title = await page.request.get("/api/titles/movie-329865");
    return r.fulfill({ json: await title.json() });
  });
  await go(page, "#/activity");
  await page
    .getByRole("region", { name: "History" })
    .getByRole("button", { name: "Retry Arrival" })
    .click();
  await expect(page.locator(".toast")).toContainText(
    "AIOStreams did not answer",
  );
  await page
    .locator(".toast")
    .getByRole("button", { name: "Try again" })
    .click();
  await expect.poll(() => attempts).toBe(2);
  await expect(page.locator(".toast")).toContainText(/Arrival/);
});

test("a series waiting on episodes waits under Up next by name, and one with none waits for a release", async ({
  page,
}) => {
  await serveQueue(page, {
    downloads: [],
    titles: [
      lib({
        id: "series-1408",
        kind: "series",
        title: "House",
        searchingEpisodes: ["s04e02", "s04e03"],
        badge: { state: "partial_season", label: "Season 4" },
      }),
      lib({ id: "series-60622", kind: "series", title: "Fargo" }),
      lib({
        id: "series-226745",
        kind: "series",
        title: "Severance",
        badge: { state: "searching", label: "Searching" },
      }),
    ],
  });
  await go(page, "#/activity");
  const queue = page.getByRole("region", { name: "Up next" });
  const house = queue.getByRole("link", { name: /^House/ });
  await expect(house).toHaveAccessibleDescription(/S04E02, S04E03/);
  await expect(
    house.locator("xpath=ancestor::*[@data-state][1]"),
  ).toHaveAttribute("data-state", "wanted");
  await expect(
    queue.getByRole("link", { name: /^Severance/ }),
  ).toHaveAccessibleDescription(/Waiting for a release to appear\./);
  await expect(queue.getByRole("link", { name: /^Fargo/ })).toHaveCount(0);
});

test("Show more reveals five history entries at a time", async ({ page }) => {
  await serveQueue(page, { downloads: [] });
  const history = Array.from({ length: 12 }, (_, i) => ({
    ...imported,
    id: `entry-${i}`,
  }));
  await page.route(/\/api\/history(\?|$)/, (r) =>
    r.fulfill({ json: { history } }),
  );
  await go(page, "#/activity");
  const region = page.getByRole("region", { name: "History" });
  const rows = region.getByRole("listitem");
  const more = region.getByRole("button", { name: "Show more" });
  await expect(rows).toHaveCount(5);
  await more.click();
  await expect(rows).toHaveCount(10);
  await more.click();
  await expect(rows).toHaveCount(12);
  await expect(more).toHaveCount(0);
});

test("older history comes a page at a time, offered only while there is more", async ({
  page,
}) => {
  await serveQueue(page, { downloads: [] });
  const all = [failed, notVideo, imported];
  const asked: string[] = [];
  await page.route(/\/api\/history(\?|$)/, (r) => {
    const url = new URL(r.request().url());
    asked.push(url.search);
    const cursor = url.searchParams.get("cursor");
    const from = cursor ? all.findIndex((h) => h.id === cursor) + 1 : 0;
    const rows = all.slice(from, from + 2);
    return r.fulfill({
      json:
        from + 2 < all.length
          ? { history: rows, nextCursor: rows[rows.length - 1].id }
          : { history: rows },
    });
  });
  await go(page, "#/activity");
  const history = page.getByRole("region", { name: "History" });
  await expect(history.getByText(/no data for 1 minute/)).toBeVisible();
  await expect(history.getByRole("listitem")).toHaveCount(2);
  await page.getByRole("button", { name: "Show more" }).click();
  await expect(history.getByText(/Imported House - S04E01/)).toBeVisible();
  await expect(history.getByRole("listitem")).toHaveCount(3);
  await expect(page.getByRole("button", { name: "Show more" })).toHaveCount(0);
  expect(asked).toEqual(["?limit=100", "?limit=100&cursor=h-fake"]);
});

test("a caching download says Fetching on TorBox with its own percent and bar, not Downloading", async ({
  page,
}) => {
  await serveQueue(page, {
    downloads: [
      movie({}),
      movie({
        id: "dl-5",
        titleId: "movie-335984",
        titleName: "Blade Runner 2049",
        state: "caching",
        percent: 42,
        bytesDone: 0,
        bytesTotal: 3 * GB,
      }),
    ],
  });
  await go(page, "#/activity");
  const cards = page.getByRole("list", { name: "Downloads" }).locator("li.grp");
  await expect(cards).toHaveCount(2);
  await expect(cards.nth(1)).toHaveAttribute("data-state", "caching");
  await expect(cards.nth(1).getByText("Fetching on TorBox")).toBeVisible();
  await expect(cards.nth(1).getByText("42%")).toBeVisible();
  await expect(cards.nth(1).getByText("Downloading")).toHaveCount(0);
  await expect(
    cards
      .nth(1)
      .getByRole("progressbar", { name: "Blade Runner 2049 progress" }),
  ).toHaveAttribute("aria-valuenow", "42");
});

test("an empty board is quiet: its note is no alert and offers nothing to press", async ({
  page,
}) => {
  await serveQueue(page, { downloads: [] });
  await go(page, "#/activity");
  const empty = page.locator(".page-activity .state");
  await expect(empty).toContainText(/^Nothing yet\. Downloads and searches/);
  await expect(empty.getByRole("alert")).toHaveCount(0);
  await expect(empty.getByRole("button")).toHaveCount(0);
});

test("nothing downloading and nothing in history are quiet notes, not alerts", async ({
  page,
}) => {
  const world: Queue = { downloads: [], history: [failed] };
  await serveQueue(page, world);
  await go(page, "#/activity");
  await expect(page.getByText("Nothing is downloading.")).toBeVisible();
  await expect(
    page.getByRole("alert").filter({ hasText: "Nothing is downloading." }),
  ).toHaveCount(0);

  world.downloads = [movie({})];
  world.history = [];
  await go(page, "#/activity");
  await expect(page.getByText("Nothing has happened yet.")).toBeVisible();
  await expect(
    page.getByRole("alert").filter({ hasText: "Nothing has happened yet." }),
  ).toHaveCount(0);
});

test("the page shows a skeleton of the board while it loads, then the board", async ({
  page,
}) => {
  await serveQueue(page, { downloads: [movie({})] });
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  await page.route(/\/api\/downloads$/, async (r) => {
    await held;
    return r.fallback();
  });
  await go(page, "#/activity");
  await expect(
    page.getByRole("status").filter({ hasText: "Loading activity" }),
  ).toBeAttached();
  await expect(page.locator(".page-activity .sk").first()).toBeVisible();
  release();
  await expect(
    page.getByRole("list", { name: "Downloads", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".page-activity .sk")).toHaveCount(0);
});

async function pausable(page: Page, world: Queue) {
  await serveQueue(page, world);
  await page.route(/\/api\/downloads\/dl-dune\/(pause|resume)$/, (r) => {
    const pause = r.request().url().endsWith("/pause");
    world.downloads = world.downloads.map((d) => ({
      ...d,
      state: pause
        ? "paused"
        : (d.percent as number) > 0
          ? "downloading"
          : "queued",
    }));
    return r.fulfill({ json: world.downloads[0] });
  });
  await go(page, "#/activity");
}

test("pausing and resuming keeps focus on the download's own button", async ({
  page,
}) => {
  await pausable(page, { downloads: [movie({})] });
  await page.getByRole("button", { name: "Pause Dune" }).click();
  await expect(page.getByRole("button", { name: "Resume Dune" })).toBeFocused();
  await page.getByRole("button", { name: "Resume Dune" }).click();
  await expect(page.getByRole("button", { name: "Pause Dune" })).toBeFocused();
});

test("a download paused before it started waits in Up next again when resumed, and focus follows it", async ({
  page,
}) => {
  await pausable(page, {
    downloads: [movie({ state: "paused", percent: 0, bytesDone: 0 })],
  });
  await page.getByRole("button", { name: "Resume Dune" }).click();
  await expect(
    page
      .getByRole("list", { name: "Up next" })
      .getByRole("button", { name: "Pause all downloads of Dune" }),
  ).toBeFocused();
  await expect(page.getByRole("list", { name: "Downloads" })).toHaveCount(0);
});

test("a resumed movie still waiting for a slot keeps its place in Downloading", async ({
  page,
}) => {
  const world = {
    downloads: [
      movie({ state: "paused", bytesPerSecond: 0 }),
      movie({
        id: "dl-arrival",
        titleId: "movie-329865",
        titleName: "Arrival",
        releaseName: "Arrival.2016.1080p",
        percent: 12,
      }),
    ],
  };
  await serveQueue(page, world);
  const queued = movie({ state: "queued", bytesPerSecond: 0 });
  await page.route(/\/api\/downloads\/dl-dune\/resume$/, (r) => {
    world.downloads[0] = queued;
    return r.fulfill({ json: queued });
  });
  await go(page, "#/activity");
  const names = page
    .getByRole("list", { name: "Downloads" })
    .locator(":scope > li h3");
  await expect(names).toHaveText(["Dune", "Arrival"]);

  await page.getByRole("button", { name: "Resume Dune" }).click();
  await expect(page.getByRole("button", { name: "Pause Dune" })).toBeVisible();
  await expect(names).toHaveText(["Dune", "Arrival"]);
  await expect(page.getByRole("list", { name: "Up next" })).toHaveCount(0);
});
