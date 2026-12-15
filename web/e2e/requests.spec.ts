import { expect, go, test } from "./fixtures";
import { reshape, serveQueue } from "./reshape";
import { countReads, holdStream, settled } from "./stream";

test("Explore comes back from memory on a second visit, without asking the service again", async ({
  page,
}) => {
  const reads = countReads(page);
  const library = page.getByRole("region", { name: "Library" });
  const shelf = library
    .getByRole("region")
    .filter({ has: page.getByRole("heading") });
  await go(page, "#/grid");
  await library.getByRole("button", { name: "Explore" }).click();
  await expect(shelf.first()).toBeVisible();
  await library.getByRole("button", { name: /^Library/ }).click();
  await expect(page.getByRole("combobox", { name: /^State:/ })).toBeVisible();

  let held = true;
  await page.route(/\/api\/explore$/, async (r) => {
    while (held) await new Promise((ok) => setTimeout(ok, 50));
    await r.fallback();
  });
  await library.getByRole("button", { name: "Explore" }).click();
  await expect(shelf.first()).toBeVisible();
  held = false;
  expect(reads.of("/api/explore")).toBe(1);
});

test("closing a title or Health back to the grid reads neither Health nor the queue again", async ({
  page,
}) => {
  const reads = countReads(page);
  await go(page, "#/grid");
  await expect.poll(() => reads.of("/api/health")).toBe(1);
  await expect.poll(() => reads.of("/api/downloads")).toBe(1);

  await page
    .getByRole("button", { name: /^Blade Runner 2049 \(2017\)/ })
    .first()
    .click();
  const main = page.getByRole("main");
  await expect(
    main.getByRole("heading", { name: "Blade Runner 2049", level: 1 }),
  ).toBeVisible();
  reads.reset();
  await page.getByRole("button", { name: "Back" }).click();
  await expect(page).toHaveURL(/#\/grid$/);
  await settled(page);
  expect(reads.of("/api/health")).toBe(0);
  expect(reads.of("/api/downloads")).toBe(0);

  await page.getByRole("link", { name: "Health" }).click();
  await expect(
    page.getByRole("heading", { name: "Health", level: 1 }),
  ).toBeVisible();
  await expect.poll(() => reads.of("/api/health")).toBe(1);
  reads.reset();
  await page.getByRole("button", { name: "Close" }).click();
  await expect(page).toHaveURL(/#\/grid$/);
  await settled(page);
  expect(reads.of("/api/health")).toBe(0);
  expect(reads.of("/api/downloads")).toBe(0);
});

test("a movie with no file asks for no subtitles while it moves toward one, and ignores the queue's Pause all", async ({
  page,
}) => {
  const id = "movie-335984";
  const emit = await holdStream(page);
  const reads = countReads(page);
  const now: { badge: unknown; file?: unknown } = {
    badge: { state: "not_found", label: "Not found" },
  };
  await reshape(page, new RegExp(`/api/titles/${id}$`), (t) => ({
    ...t,
    ...now,
  }));
  await go(page, `#/title/${id}`);
  const main = page.getByRole("main");
  await expect(
    main.getByRole("heading", { name: "Blade Runner 2049", level: 1 }),
  ).toBeVisible();
  const titleReads = () => reads.of(`/api/titles/${id}`);
  const subtitleReads = () => reads.of(`/api/titles/${id}/subtitles`);
  const before = titleReads();

  await emit("downloads", { paused: true });
  await settled(page);
  expect(titleReads()).toBe(before);

  for (const [i, next] of [
    { state: "wanted", label: "Wanted" },
    { state: "searching", label: "Searching" },
    { state: "downloading", label: "Downloading 5%", percent: 5 },
  ].entries()) {
    now.badge = next;
    await emit("title", { titleId: id, badge: next });
    await expect.poll(titleReads).toBe(before + i + 1);
  }
  await expect(main.getByRole("button", { name: "Pause" })).toBeVisible();
  await settled(page);
  expect(subtitleReads()).toBe(0);

  now.badge = { state: "downloaded", label: "Downloaded" };
  now.file = { name: "Blade.Runner.2049.2017.1080p.mkv", sizeBytes: 1 };
  await emit("title", { titleId: id, badge: now.badge });
  await expect.poll(subtitleReads).toBe(1);
});

test("progress on Activity moves the bar in place, and only a download it has not seen reads the queue again", async ({
  page,
}) => {
  const emit = await holdStream(page);
  // A queue of its own: the shared fake's downloads finish while earlier specs run.
  await serveQueue(page, {
    downloads: [
      {
        id: "dl-1",
        titleId: "movie-693134",
        titleName: "Dune: Part Two",
        releaseName: "Dune.Part.Two.2024.2160p.WEB-DL",
        state: "downloading",
        percent: 43,
        bytesDone: 43,
        bytesTotal: 100,
        stalled: false,
        bytesPerSecond: 1,
      },
    ],
  });
  const reads = countReads(page);
  await go(page, "#/activity");
  const bar = page.getByRole("progressbar", {
    name: "Dune: Part Two progress",
  });
  await expect(bar).toBeVisible();
  reads.reset();

  const tick = (downloadId: string, titleId: string, percent: number) =>
    emit("progress", {
      downloadId,
      titleId,
      state: "downloading",
      percent,
      bytesDone: percent,
      bytesTotal: 100,
      bytesPerSecond: 1,
    });
  for (const percent of [50, 51, 52])
    await tick("dl-1", "movie-693134", percent);
  await expect(bar).toHaveAttribute("aria-valuenow", "52");
  await expect(bar.locator("i")).toHaveAttribute(
    "style",
    /transform: scaleX\(0\.52\)/,
  );
  await settled(page);
  expect(reads.of(/^\/api\/(downloads|history|titles)$/)).toBe(0);

  await tick("dl-new", "movie-693134", 1);
  await expect.poll(() => reads.of("/api/downloads")).toBe(1);
  await settled(page);
  expect(reads.of("/api/history")).toBe(0);
  expect(reads.of("/api/titles")).toBe(0);
});
