import { expect, go, test, type Page } from "./fixtures";

const tiles = (page: Page) =>
  page.getByRole("list", { name: "Library titles" }).getByRole("button");
const state = (page: Page) => page.getByRole("combobox", { name: /^State:/ });
const title = (page: Page) =>
  page.getByRole("main").getByRole("heading", { level: 1 });

test("the strip is Movies and Series, then the state filter with each state and its count", async ({
  page,
}) => {
  await go(page, "#/grid");
  const strip = page.getByRole("group", { name: "Filter the library" });
  await expect(strip.getByRole("button")).toHaveCount(2);
  await expect(strip.getByRole("button").first()).toHaveAccessibleName(
    /^Movies, \d+$/,
  );
  await expect(strip.getByRole("button").last()).toHaveAccessibleName(
    /^Series, \d+$/,
  );
  await state(page).click();
  await expect(
    page.getByRole("listbox", { name: "State" }).getByRole("option"),
  ).toHaveText([
    /^All\s*\d+$/,
    /^Downloaded\s*\d+$/,
    /^Downloading\s*\d+$/,
    /^Wanted\s*\d+$/,
    /^Needs attention\s*\d+$/,
    /^Not monitored\s*\d+$/,
  ]);
});

test("a state and a kind narrow together, each showing what it counts, and a reload keeps both", async ({
  page,
}) => {
  await go(page, "#/grid");
  const countOf = async () =>
    Number(/(\d+)$/.exec((await state(page).getAttribute("aria-label"))!)![1]);
  await expect(state(page)).toHaveAccessibleName(/^State: All, \d+$/);
  const all = await countOf();
  await expect(tiles(page)).toHaveCount(all);

  await state(page).click();
  await page.getByRole("option", { name: /^Needs attention/ }).click();
  await expect(state(page)).toHaveAccessibleName(
    /^State: Needs attention, \d+$/,
  );
  const attention = await countOf();
  expect(attention).toBeGreaterThan(0);
  await expect(tiles(page)).toHaveCount(attention);
  for (const name of await tiles(page).evaluateAll((els) =>
    els.map((e) => e.getAttribute("aria-label")!),
  ))
    expect(name).toMatch(/Stuck|Not found|not downloaded|Season/);

  await page.getByRole("button", { name: /^Movies, / }).click();
  const movies = await tiles(page).count();
  expect(movies).toBeLessThan(attention);
  for (const name of await tiles(page).evaluateAll((els) =>
    els.map((e) => e.textContent!),
  ))
    expect(name).toContain("Movie");

  await page.reload();
  await expect(state(page)).toHaveAccessibleName(/^State: Needs attention/);
  await expect(tiles(page)).toHaveCount(movies);

  await state(page).click();
  await page.getByRole("option", { name: /^All/ }).click();
  await page.getByRole("button", { name: /^Movies, / }).click();
  await expect(tiles(page)).toHaveCount(all);
});

test("the keyboard opens the state filter, picks a state, and Esc closes it keeping focus", async ({
  page,
}) => {
  await go(page, "#/grid");
  await state(page).focus();
  await page.keyboard.press("Enter");
  const list = page.getByRole("listbox", { name: "State" });
  await expect(list).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(list).toHaveCount(0);
  await expect(state(page)).toBeFocused();
  await expect(
    page.getByRole("list", { name: "Library titles" }),
  ).toBeVisible();

  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(state(page)).toHaveAccessibleName(/^State: Downloaded/);
  await state(page).click();
  await page.getByRole("option", { name: /^All/ }).click();
});

test("clicking outside the search panel closes it and clears the query; inside keeps it", async ({
  page,
}) => {
  await go(page, "#/grid");
  const search = page.getByRole("searchbox");
  await search.fill("dune");
  const results = page.getByRole("list", { name: "Results" });
  await expect(results.getByRole("button").first()).toBeVisible();
  await page.locator(".search-panel").click({ position: { x: 4, y: 4 } });
  await expect(results).toBeVisible();

  await page.mouse.click(5, 795);
  await expect(results).toHaveCount(0);
  await expect(search).toHaveValue("");
  await expect(page.locator(".ts")).toHaveCount(0);

  await search.fill("dune");
  await expect(results.getByRole("button").first()).toBeVisible();
  await page.getByRole("button", { name: "Clear search" }).click();
  await expect(search).toHaveValue("");
  await expect(results).toHaveCount(0);
});

test("a search result opens its page and closing it hands focus back to the result", async ({
  page,
}) => {
  await go(page, "#/grid");
  await page.getByRole("searchbox").fill("dune");
  const result = page
    .getByRole("list", { name: "Results" })
    .getByRole("button", { name: /^Dune: Part Two/ });
  await result.click();
  await expect(title(page)).toHaveText("Dune: Part Two");
  await page.getByRole("main").getByRole("button", { name: "Back" }).click();
  await expect(result).toBeFocused();
});

test("a title opened from the grid steps through the grid as filtered, and Back lands on the last one shown", async ({
  page,
}) => {
  await go(page, "#/grid");
  await page.getByRole("button", { name: /^Movies, / }).click();
  const names = await tiles(page).evaluateAll((els) =>
    els.map((e) => e.getAttribute("aria-label")!.replace(/ \(\d{4}\),.*$/, "")),
  );
  await tiles(page).first().click();
  const main = page.getByRole("main");
  await expect(
    main.getByRole("button", { name: /^Previous title/ }),
  ).toHaveCount(0);
  await expect(title(page)).toHaveText(names[0]);

  await page.keyboard.press("ArrowRight");
  await expect(title(page)).toHaveText(names[1]);
  await main.getByRole("button", { name: /^Next title/ }).click();
  await expect(title(page)).toHaveText(names[2]);
  await main.getByRole("button", { name: /^Previous title/ }).click();
  await expect(title(page)).toHaveText(names[1]);

  await page.keyboard.press("Escape");
  await expect(page.locator(".ts")).toHaveCount(0);
  await expect(tiles(page).nth(1)).toBeFocused();
  await page.getByRole("button", { name: /^Movies, / }).click();
});

test("a title opened by its typed address has no previous or next", async ({
  page,
}) => {
  await go(page, "#/title/movie-329865");
  await expect(title(page)).toHaveText("Arrival");
  await expect(
    page.getByRole("button", { name: /^(Previous|Next) title/ }),
  ).toHaveCount(0);
  await page.keyboard.press("ArrowRight");
  await expect(title(page)).toHaveText("Arrival");
});

test("the open state menu closes when the browser goes back", async ({
  page,
}) => {
  await go(page, "#/grid");
  await page.evaluate(() => history.pushState(null, "", "#/grid"));
  await state(page).click();
  await expect(page.getByRole("listbox", { name: "State" })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("listbox", { name: "State" })).toHaveCount(0);
  await expect(state(page)).toHaveAttribute("aria-expanded", "false");
});
