import { reshape } from "./reshape";
import { expect, go, test, type Page } from "./fixtures";

const WALL = /\/api\/wall(\?|$)/;
type Item = { source: string; title: Record<string, unknown> };
const cells = (page: Page) => page.locator(".cell");

test("a blank query never reaches the API and keeps the library", async ({
  page,
}) => {
  let searches = 0;
  page.on("request", (r) => {
    if (/\/api\/search/.test(r.url())) searches++;
  });
  await go(page, "#/grid");
  await expect(cells(page).first()).toBeVisible();
  await page.getByRole("searchbox").fill("   ");
  await page.waitForTimeout(400);
  expect(searches).toBe(0);
  await expect(page.getByRole("list", { name: "Results" })).toHaveCount(0);
});

test("a poster that fails falls back to the title, and a tile with no year shows no 0", async ({
  page,
  errors,
}) => {
  errors.allow(404, /\/api\/images\/poster\/broken$/);
  await page.route(/\/api\/images\/poster\/broken$/, (r) =>
    r.fulfill({ status: 404, body: "" }),
  );
  let names: string[] = [];
  const walled = page.waitForResponse(WALL);
  await reshape(page, WALL, (w) => {
    const items = (w.items as Item[]).filter((i) => i.source === "library");
    const [first, second, third] = items;
    first.title = { ...first.title, posterPath: "/api/images/poster/broken" };
    second.title = { ...second.title, year: 0, kind: "movie" };
    third.title = { ...third.title, year: 0, kind: "series" };
    names = [first, second, third].map((i) => i.title.title as string);
    return { ...w, items };
  });
  await go(page, "#/grid");
  await walled;
  const broken = cells(page).filter({ hasText: names[0] }).first();
  await expect(broken.locator(".art-fallback")).toContainText(names[0]);
  await expect(broken.locator("img")).toHaveCount(0);
  for (const [i, kind] of [
    [1, "Movie"],
    [2, "Series"],
  ] as const) {
    const tile = page
      .getByRole("button", { name: new RegExp(`^${names[i]}(,|$)`) })
      .first();
    await expect(tile.locator(".cell-meta")).toHaveText(kind);
    await expect(tile).not.toHaveAccessibleName(/\b0\b/);
  }
});

test("Search now on a title not yet found moves its tile to Searching once the page is left; its toast closes by X or Esc", async ({
  page,
}) => {
  let searches = 0;
  await page.route(/\/api\/titles\/movie-335984\/search$/, async (r) => {
    const t = await (await page.request.get("/api/titles/movie-335984")).json();
    searches++;
    return r.fulfill({
      json:
        searches < 3
          ? t
          : { ...t, badge: { state: "searching", label: "Searching" } },
    });
  });
  await go(page, "#/grid");
  await page
    .getByRole("button", { name: /^Blade Runner 2049 \(2017\), Not found/ })
    .first()
    .click();
  const main = page.getByRole("main");
  await expect(
    main.getByRole("heading", { name: "Blade Runner 2049", level: 1 }),
  ).toBeVisible();
  await main.getByRole("button", { name: "Search now", exact: true }).click();
  const toast = page.locator(".toast");
  await expect(toast).toContainText("Blade Runner 2049");
  await toast.getByRole("button", { name: "Dismiss" }).click();
  await expect(toast).toHaveCount(0);

  await main.getByRole("button", { name: "Search now", exact: true }).click();
  await toast.getByRole("button", { name: "Dismiss" }).focus();
  await page.keyboard.press("Escape");
  await expect(toast).toHaveCount(0);
  await expect(page).toHaveURL(/#\/title\/movie-335984$/);
  await expect(main.getByRole("heading", { level: 1 })).toBeVisible();

  await main.getByRole("button", { name: "Search now", exact: true }).click();
  await expect(toast).toContainText("Blade Runner 2049");
  await page.getByRole("button", { name: "Back" }).click();
  await expect(
    page
      .getByRole("button", { name: /^Blade Runner 2049 \(2017\), Searching/ })
      .first(),
  ).toBeVisible();
});
