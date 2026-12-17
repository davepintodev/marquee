import { reshape } from "./reshape";
import { expect, go, refuse, test, type Locator, type Page } from "./fixtures";

const WALL = /\/api\/wall(\?|$)/;
type Item = { source: string; title: Record<string, unknown> };
const cells = (page: Page) => page.locator(".cell");

test("a poster that fails falls back to the title", async ({
  page,
  errors,
}) => {
  errors.allow(404, /\/api\/images\/poster\/broken(\?|$)/);
  await page.route(/\/api\/images\/poster\/broken(\?|$)/, (r) =>
    r.fulfill({ status: 404, body: "" }),
  );
  let name = "";
  const walled = page.waitForResponse(WALL);
  await reshape(page, WALL, (w) => {
    const items = (w.items as Item[]).filter((i) => i.source === "library");
    items[0].title = {
      ...items[0].title,
      posterPath: "/api/images/poster/broken",
    };
    name = items[0].title.title as string;
    return { ...w, items };
  });
  await go(page, "#/grid");
  await walled;
  const broken = cells(page).filter({ hasText: name }).first();
  await expect(broken.locator(".art-fallback")).toContainText(name);
  await expect(broken.locator("img")).toHaveCount(0);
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

const busy = (page: Page) => [
  page.locator(".grid-screen [aria-label='Library']"),
  page.locator("[aria-label='Posters']"),
];

test("a failed wall stops reading as loading", async ({ page, errors }) => {
  await refuse(page, errors, WALL, 502, "down");
  await go(page, "#/grid");
  await expect(
    page.locator(".library-stage").getByRole("alert"),
  ).not.toBeEmpty();
  for (const el of busy(page))
    await expect(el).toHaveAttribute("aria-busy", "false");
});

// The front covers the grid by fading it out, so "hidden" means an ancestor
// at opacity 0 as well as display or visibility.
const shown = (el: Locator) =>
  el.evaluate((e) => {
    for (let n: Element | null = e; n; n = n.parentElement) {
      const s = getComputedStyle(n);
      if (
        s.opacity === "0" ||
        s.visibility === "hidden" ||
        s.display === "none"
      )
        return false;
    }
    return true;
  });

for (const [how, out] of [
  ["Esc", (page: Page) => page.keyboard.press("Escape")],
  ["browser Back", (page: Page) => page.goBack()],
] as const)
  test(`the wall reached from Explore by ${how} shows none of Explore's shelves, and the invite brings them back`, async ({
    page,
  }) => {
    await go(page, "");
    await page.evaluate(() => (window.location.hash = "#/explore"));
    const shelf = page.getByRole("heading", { name: "Trending this week" });
    await expect(shelf).toBeVisible();

    await out(page);
    await expect(page.locator(".app")).toHaveAttribute("data-screen", "front");
    await expect.poll(() => shown(page.locator(".explore"))).toBe(false);
    await expect.poll(() => shown(shelf)).toBe(false);

    await page
      .getByRole("button", { name: /what are we watching tonight\?/i })
      .click();
    await expect(page).toHaveURL(/#\/explore$/);
    await expect.poll(() => shown(page.locator(".explore"))).toBe(true);
  });

test("a toast whose trigger left with its page hands focus to the screen underneath on Esc", async ({
  page,
}) => {
  await page.route(/\/api\/titles\/[^/]+\/not-interested$/, (r) =>
    r.fulfill({ status: 204 }),
  );
  await go(page, "#/explore");
  await page
    .getByRole("list", { name: "Trending this week" })
    .getByRole("button", { name: /^Oppenheimer \(2023\)/ })
    .click();
  const title = page.getByRole("main", { name: "Oppenheimer" });
  await title.getByRole("button", { name: "More actions" }).click();
  await title.getByRole("button", { name: "Not interested" }).click();
  const dismiss = page.getByRole("button", { name: "Dismiss" });
  await expect(dismiss).toBeVisible();
  await title.getByRole("button", { name: "Back" }).click();
  await expect(title).toHaveCount(0);

  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  await dismiss.focus();
  await page.keyboard.press("Escape");
  if (await dismiss.evaluate((e) => e === document.activeElement))
    await page.keyboard.press("Escape");
  await expect(dismiss).toHaveCount(0);
  await expect(page.getByRole("main")).toBeFocused();
});
