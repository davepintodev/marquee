import { expect, test, type Page } from "./fixtures";

async function go(page: Page, hash: string) {
  await page.goto("about:blank");
  await page.goto(`/${hash}`);
}

const library = (page: Page) => page.getByRole("region", { name: "Library" });
const shelves = (page: Page) =>
  library(page)
    .getByRole("region")
    .filter({ has: page.getByRole("heading") });

test("Explore is the second half of the library switch; Library brings the filters back", async ({
  page,
}) => {
  await go(page, "#/grid");
  await expect(
    page.getByRole("navigation", { name: "Pages" }).getByRole("link", {
      name: "Explore",
    }),
  ).toHaveCount(0);
  await library(page).getByRole("button", { name: "Explore" }).click();
  await expect(page).toHaveURL(/#\/explore$/);
  await expect(
    page.getByRole("heading", { name: "Explore", level: 1 }),
  ).toBeVisible();
  await expect(page.getByRole("combobox", { name: /^State:/ })).toHaveCount(0);
  await expect(shelves(page).first()).toBeVisible();

  await library(page)
    .getByRole("button", { name: /^Library/ })
    .click();
  await expect(page.getByRole("combobox", { name: /^State:/ })).toBeVisible();
  await expect(page).toHaveURL(/#\/grid$/);
});

test("Movies or Series narrows the shelves, a second press brings both, and Discover opens on that kind", async ({
  page,
}) => {
  await go(page, "#/explore");
  await expect(shelves(page).first()).toBeVisible();
  const all = await shelves(page).count();
  const kinds = library(page).getByRole("group", { name: "Movies or series" });

  await kinds.getByRole("button", { name: "Series" }).click();
  await expect(kinds.getByRole("button", { name: "Series" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(shelves(page).getByText("Out to stream now")).toHaveCount(0);
  expect(await shelves(page).count()).toBeLessThan(all);

  await library(page).getByRole("button", { name: "Discover" }).click();
  await expect(
    page.getByRole("heading", { name: "Discover", level: 1 }),
  ).toBeVisible();
  await expect(kinds.getByRole("button", { name: "Series" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await library(page).getByRole("button", { name: "Shelves" }).click();
  await kinds.getByRole("button", { name: "Series" }).click();
  await expect(shelves(page)).toHaveCount(all);
});

test("a shelf's own buttons scroll it sideways, and the arrow keys walk its posters", async ({
  page,
}) => {
  await go(page, "#/explore");
  const shelf = library(page).getByRole("region", {
    name: "Trending this week",
  });
  const row = shelf.getByRole("list", { name: "Trending this week" });
  await expect(row.getByRole("button").first()).toBeVisible();
  await shelf
    .getByRole("button", { name: "Scroll Trending this week right" })
    .click();
  await expect
    .poll(() => row.evaluate((el) => el.scrollLeft))
    .toBeGreaterThan(0);
  await expect(
    shelf.getByRole("button", { name: "Scroll Trending this week left" }),
  ).toBeEnabled();

  await row.getByRole("button").first().focus();
  await page.keyboard.press("ArrowRight");
  await expect(row.getByRole("button").nth(1)).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(row.getByRole("button").first()).toBeFocused();
});

test("a shelf poster opens the title page, steps through that shelf, and Back returns to the poster", async ({
  page,
}) => {
  await go(page, "#/explore");
  const row = page.getByRole("list", { name: "Trending this week" });
  const first = row.getByRole("button").first();
  const second = (await row
    .getByRole("button")
    .nth(1)
    .getAttribute("aria-label"))!;
  await first.click();
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { level: 1 })).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(main.getByRole("heading", { level: 1 })).toHaveText(
    second.replace(/ \(\d{4}\).*$/, "").replace(/,.*$/, ""),
  );
  await main.getByRole("button", { name: "Back" }).click();
  await expect(page).toHaveURL(/#\/explore$/);
  await expect(row.getByRole("button").nth(1)).toBeFocused();
});

test("Not interested takes a title off every shelf with Undo in the toast, and Undo puts it back", async ({
  page,
}) => {
  await go(page, "#/explore");
  const acclaimed = page.getByRole("list", {
    name: "Acclaimed you don't have",
  });
  const poster = acclaimed.getByRole("button").first();
  const name = (await poster.getAttribute("aria-label"))!;
  await poster.click();
  const main = page.getByRole("main");
  await main.getByRole("button", { name: "More actions" }).click();
  await main.getByRole("button", { name: "Not interested" }).click();
  const toast = page.locator(".toast");
  await expect(toast).toBeVisible();
  await expect(main.getByRole("heading", { level: 1 })).toBeVisible();

  await main.getByRole("button", { name: "Back" }).click();
  await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0);

  await toast.getByRole("button", { name: "Undo" }).click();
  await expect(
    acclaimed.getByRole("button", { name, exact: true }),
  ).toBeVisible();
});

test("a title already in the library offers no Not interested", async ({
  page,
}) => {
  await go(page, "#/title/movie-687163");
  const main = page.getByRole("main");
  await main.getByRole("button", { name: "More actions" }).click();
  await expect(main.getByRole("button", { name: "Remove…" })).toBeVisible();
  await expect(
    main.getByRole("button", { name: "Not interested" }),
  ).toHaveCount(0);
});

test("Discover's filters live in the address, through a reload and a title's Back", async ({
  page,
}) => {
  await go(page, "#/explore/discover");
  await expect(
    page.getByRole("status").filter({ hasText: /^\d+ titles?$/ }),
  ).toBeVisible();
  const genre = page.getByRole("combobox", { name: /Genre$/ });
  await genre.click();
  const list = page.getByRole("listbox");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(list).toHaveCount(0);
  await expect(page).toHaveURL(/#\/explore\/discover\?.*genre=/);
  const chosen = await genre.textContent();

  await page.reload();
  await expect(page.getByRole("combobox", { name: /Genre$/ })).toHaveText(
    chosen!,
  );

  const results = page.getByRole("list", { name: "Discover results" });
  await results.getByRole("button").first().click();
  await page.getByRole("main").getByRole("button", { name: "Back" }).click();
  await expect(page).toHaveURL(/#\/explore\/discover\?.*genre=/);
  await expect(page.getByRole("combobox", { name: /Genre$/ })).toHaveText(
    chosen!,
  );
});

test("Esc on an open Discover list closes only the list", async ({ page }) => {
  await go(page, "#/explore/discover");
  await page.getByRole("combobox", { name: /Decade$/ }).click();
  await expect(page.getByRole("listbox")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Discover", level: 1 }),
  ).toBeVisible();
});

test("a cast member opens their page; a filmography poster opens its title and Back comes back to the person", async ({
  page,
}) => {
  await go(page, "#/title/movie-693134");
  await page
    .getByRole("list", { name: "Cast" })
    .getByRole("button")
    .first()
    .click();
  const person = page.getByRole("main", { name: "Timothée Chalamet" });
  await expect(
    person.getByRole("heading", { name: "Known for" }),
  ).toBeVisible();
  const films = person
    .getByRole("region", { name: "Known for" })
    .getByRole("button");
  await expect(films.first()).toHaveAccessibleName(/^Dune: Part Two \(2024\)/);
  await expect(films.nth(1)).toHaveAccessibleName("Dune (2021)");

  await films.nth(1).click();
  await expect(
    page.getByRole("heading", { name: "Dune", level: 1 }),
  ).toBeVisible();
  await page.getByRole("main").getByRole("button", { name: "Back" }).click();
  await expect(
    person.getByRole("heading", { name: "Known for" }),
  ).toBeVisible();

  await person.getByRole("button", { name: "Back" }).click();
  await expect(
    page.getByRole("heading", { name: "Dune: Part Two", level: 1 }),
  ).toBeVisible();
});
