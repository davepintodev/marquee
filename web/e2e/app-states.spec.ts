import { reshape } from "./reshape";
import { expect, go, refuse, test, type Locator, type Page } from "./fixtures";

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
  await page.clock.install();
  await go(page, "#/grid");
  await expect(cells(page).first()).toBeVisible();
  await page.getByRole("searchbox").fill("   ");
  await page.clock.runFor(400);
  expect(searches).toBe(0);
  await expect(page.getByRole("list", { name: "Results" })).toHaveCount(0);
});

test("a poster that fails falls back to the title, and a tile with no year shows no 0", async ({
  page,
  errors,
}) => {
  errors.allow(404, /\/api\/images\/poster\/broken(\?|$)/);
  await page.route(/\/api\/images\/poster\/broken(\?|$)/, (r) =>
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

async function holdWall(page: Page, body?: unknown) {
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  await page.route(WALL, async (r) => {
    await held;
    return body ? r.fulfill({ json: body }) : r.fallback();
  });
  return release;
}

const busy = (page: Page) => [
  page.locator(".grid-screen [aria-label='Library']"),
  page.locator("[aria-label='Posters']"),
];

test("the library shows a skeleton and reads as loading only while the wall loads, not once it is empty", async ({
  page,
}) => {
  const release = await holdWall(page, { items: [] });
  await go(page, "#/grid");
  const stage = page.locator(".library-stage");
  await expect(stage.locator(".sk").first()).toBeVisible();
  await expect(stage.getByRole("status")).toHaveText("Loading the library");
  await expect(stage).not.toContainText(/loading…|searching…/i);
  for (const el of busy(page))
    await expect(el).toHaveAttribute("aria-busy", "true");

  release();
  await expect(page.getByText(/your library is empty/i)).toBeVisible();
  await expect(stage.locator(".sk")).toHaveCount(0);
  for (const el of busy(page))
    await expect(el).toHaveAttribute("aria-busy", "false");
});

test("a failed wall stops reading as loading", async ({ page, errors }) => {
  await refuse(page, errors, WALL, 502, "down");
  await go(page, "#/grid");
  await expect(
    page.locator(".library-stage").getByRole("alert"),
  ).not.toBeEmpty();
  for (const el of busy(page))
    await expect(el).toHaveAttribute("aria-busy", "false");
});

test("the library's skeleton gives way to the titles", async ({ page }) => {
  const release = await holdWall(page);
  await go(page, "#/grid");
  const stage = page.locator(".library-stage");
  await expect(stage.locator(".sk").first()).toBeVisible();
  release();
  await expect(cells(page).first()).toBeVisible();
  await expect(stage.locator(".sk")).toHaveCount(0);
});

test("search shows skeleton placeholders while results are loading", async ({
  page,
}) => {
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  await page.route(/\/api\/search/, async (r) => {
    await held;
    return r.fallback();
  });
  await go(page, "#/grid");
  await expect(cells(page).first()).toBeVisible();
  await page.getByRole("searchbox").fill("dune");
  const panel = page.locator(".search-panel");
  await expect(panel.locator(".sk").first()).toBeVisible();
  release();
  await expect(page.getByRole("list", { name: /results/i })).toBeVisible();
  await expect(panel.locator(".sk")).toHaveCount(0);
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

test("the facts line of a title still loading shows no year 0", async ({
  page,
}) => {
  let id = "";
  await reshape(page, WALL, (w) => {
    const items = (w.items as Item[]).filter((i) => i.source === "library");
    items[0].title = { ...items[0].title, year: 0, kind: "movie" };
    id = items[0].title.id as string;
    return { ...w, items };
  });
  await page.route(/\/api\/titles\/[^/]+$/, (r) =>
    r.request().method() === "GET" && r.request().url().endsWith(`/${id}`)
      ? undefined
      : r.fallback(),
  );
  await go(page, "#/grid");
  await cells(page).first().click();
  await expect(page.locator(".ts-facts")).toHaveText("Movie");
});
