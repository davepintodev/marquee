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
