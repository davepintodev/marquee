import {
  afterPaint,
  expect,
  go,
  test,
  type Errors,
  type Page,
} from "./fixtures";
import { reshape } from "./reshape";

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
  // No other spec adds or hides these two, so their order is the fixture's.
  const row = page.getByRole("list", { name: "Out to stream now" });
  await row.getByRole("button", { name: /^Sinners/ }).click();
  const heading = page.getByRole("main").getByRole("heading", { level: 1 });
  await expect(heading).toHaveText("Sinners");
  await page.keyboard.press("ArrowRight");
  await expect(heading).toHaveText("Anora");
  await page.getByRole("main").getByRole("button", { name: "Back" }).click();
  await expect(page).toHaveURL(/#\/explore$/);
  await expect(row.getByRole("button", { name: /^Anora/ })).toBeFocused();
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
  await expect(page).toHaveURL(/#\/title\//);

  await main.getByRole("button", { name: "Back" }).click();
  await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0);

  await toast.getByRole("button", { name: "Undo" }).click();
  await expect(toast).toHaveCount(0);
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

const poster = (page: Page, name: RegExp) =>
  library(page).getByRole("button", { name }).first();

test("a title added from its page is on no shelf when the owner is back", async ({
  page,
}) => {
  const oppenheimer = /^Oppenheimer \(2023\)/;
  await go(page, "#/explore");
  await poster(page, oppenheimer).click();
  const main = page.getByRole("main");
  await main.getByRole("button", { name: "Add", exact: true }).click();
  await expect(
    main.getByRole("button", { name: "Monitored", exact: true }),
  ).toBeVisible();
  await main.getByRole("button", { name: "Back" }).click();
  await expect(page).toHaveURL(/#\/explore$/);
  await expect(
    page.getByRole("list", { name: "Trending this week" }),
  ).toBeVisible();
  await expect(
    library(page).getByRole("button", { name: oppenheimer }),
  ).toHaveCount(0);

  await page.request.delete("/api/titles/movie-872585");
});

test("a title marked Not interested, then added and removed, is on the shelves again", async ({
  page,
}) => {
  const name = /^Everything Everywhere All at Once \(2022\)/;
  await go(page, "#/explore");
  await poster(page, name).click();
  const main = page.getByRole("main");
  await main.getByRole("button", { name: "More actions" }).click();
  await main.getByRole("button", { name: "Not interested" }).click();
  await expect(page.locator(".toast")).toBeVisible();

  await main.getByRole("button", { name: "Add", exact: true }).click();
  await main.getByRole("button", { name: "More actions" }).click();
  await main.getByRole("button", { name: "Remove…" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", {
      name: "Remove “Everything Everywhere All at Once”",
    })
    .click();
  await expect(page).not.toHaveURL(/#\/title\//);
  await page.evaluate(() => (window.location.hash = "#/explore"));
  await expect(poster(page, name)).toBeVisible();
});

async function holdExplore(page: Page, errors: Errors) {
  errors.allow(500, /\/api\/explore$/);
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  let calls = 0;
  await page.route(/\/api\/explore$/, async (r) => {
    if (++calls > 1) return r.fallback();
    await held;
    return r.fulfill({ status: 500, json: { error: "TMDB is down" } });
  });
  return release;
}

test("while Explore loads there are skeleton rows, and a failure shows the usual error with a way to retry", async ({
  page,
  errors,
}) => {
  const release = await holdExplore(page, errors);
  await go(page, "#/explore");
  await expect(page.locator("[aria-busy='true'] .sk").first()).toBeVisible();
  await expect(page.getByText("Loading Explore")).toBeAttached();

  release();
  const failed = library(page).getByRole("alert");
  await expect(failed).toContainText(/TMDB is down/i);
  await expect(page.locator(".shelves[aria-busy='true']")).toHaveCount(0);

  await page.getByRole("button", { name: "Try again" }).click();
  await expect(
    page.getByRole("list", { name: "Trending this week" }),
  ).toBeVisible();
  await expect(page.getByText(/TMDB is down/i)).toHaveCount(0);
});

test("the end of Discover's grid loads the next page once, and a title on two pages shows once", async ({
  page,
}) => {
  const asked: string[] = [];
  page.on("request", (r) => {
    if (/\/api\/discover/.test(r.url()))
      asked.push(new URL(r.url()).searchParams.get("page") ?? "1");
  });
  let first: unknown;
  await reshape(page, /\/api\/discover/, (body) => {
    const results = body.results as unknown[];
    if (body.page === 1) first = results[0];
    else body.results = [first, ...results];
    return body;
  });
  await go(page, "#/explore/discover");
  const results = page
    .getByRole("list", { name: "Discover results" })
    .getByRole("button");
  await expect(results.first()).toBeVisible();
  await results.last().scrollIntoViewIfNeeded();
  await page.mouse.wheel(0, 4000);
  await expect.poll(() => asked).toEqual(["1", "2"]);
  await expect(page.locator(".discover")).toHaveAttribute("aria-busy", "false");
  await expect(results.filter({ hasText: /^Parasite/ })).toHaveCount(1);
  const names = await results.evaluateAll((b) =>
    b.map((e) => e.getAttribute("aria-label")),
  );
  expect(new Set(names).size).toBe(names.length);

  await results.last().scrollIntoViewIfNeeded();
  await page.mouse.wheel(0, 4000);
  await expect(results.last()).toBeInViewport();
  await afterPaint(page);
  await expect(page.locator(".discover")).toHaveAttribute("aria-busy", "false");
  expect(asked).toEqual(["1", "2"]);
});

test("switching kind keeps the filters that fit, matches runtime, and switching back restores a dropped one", async ({
  page,
}) => {
  const filters =
    "decade=2010&maxRuntime=90&minScore=7&language=ja&release=upcoming";
  await go(page, `#/explore/discover?genre=horror&${filters}`);
  const kinds = page.getByRole("group", { name: "Movies or series" });
  const hash = () => new URL(page.url()).hash;
  const pick = (name: string) =>
    page
      .getByRole("group", { name: "Discover filters" })
      .getByRole("combobox", { name: new RegExp(`, ${name}$`) });

  await kinds.getByRole("button", { name: "Series" }).click();
  await expect
    .poll(hash)
    .toBe(
      `#/explore/discover?kind=series&${filters.replace("maxRuntime=90", "maxRuntime=30")}`,
    );
  await expect(pick("Runtime")).toHaveText("Under 30 min");
  await expect(pick("Release")).toHaveText("Coming soon");
  await pick("Genre").click();
  const genres = page.getByRole("listbox", { name: "Genre" });
  await expect(genres.getByRole("option", { name: "Comedy" })).toBeVisible();
  await expect(genres.getByRole("option", { name: "Horror" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  await kinds.getByRole("button", { name: "Movies" }).click();
  await expect.poll(hash).toBe(`#/explore/discover?genre=horror&${filters}`);

  await kinds.getByRole("button", { name: "Series" }).click();
  await pick("Score").click();
  await page
    .getByRole("listbox", { name: "Score" })
    .getByRole("option", { name: "Score 8+" })
    .click();
  await kinds.getByRole("button", { name: "Movies" }).click();
  await expect
    .poll(hash)
    .toBe(`#/explore/discover?${filters.replace("minScore=7", "minScore=8")}`);
});
