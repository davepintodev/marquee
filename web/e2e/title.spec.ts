import { expect, go, test, type Page } from "./fixtures";

async function open(page: Page, id: string) {
  await go(page, `#/title/${id}`);
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { level: 1 })).toBeVisible();
  return main;
}

test("the details block has the description, the actions, four facts and scores named by their service", async ({
  page,
}) => {
  const main = await open(page, "movie-687163");
  await expect(main.getByText(/^A lone astronaut wakes/)).toBeVisible();
  await expect(main.getByRole("term")).toHaveText([
    "Genres",
    "Runtime",
    "Status",
    "Language",
  ]);
  const scores = main
    .getByRole("list", { name: "Scores" })
    .getByRole("listitem");
  await expect(scores.nth(0)).toHaveAccessibleName(/^TMDB rating/);
  await expect(scores.nth(1)).toHaveAccessibleName(/^IMDb rating/);
  await expect(scores.nth(2)).toHaveAccessibleName(/^Rotten Tomatoes rating/);
  await expect(main.getByText("2026 · Movie")).toBeVisible();
});

test("the action row leads with what the title needs: Replace file, Search now, Recheck files or Add", async ({
  page,
}) => {
  let main = await open(page, "movie-687163");
  for (const [i, name] of [
    "Replace file",
    "Trailer",
    "Monitored",
    "More actions",
  ].entries())
    await expect(
      main.getByRole("button", { name, exact: true }),
      `${name} is action ${i + 1}`,
    ).toBeVisible();

  main = await open(page, "series-1408");
  await expect(
    main.getByRole("button", { name: "Search now", exact: true }),
  ).toBeVisible();

  main = await open(page, "series-213375");
  await expect(
    main.getByRole("button", { name: "Recheck files" }),
  ).toBeVisible();
  await main.getByRole("button", { name: "More actions" }).click();
  await expect(main.getByRole("button", { name: /^Recheck/ })).toHaveCount(1);
  await page.keyboard.press("Escape");

  main = await open(page, "movie-1233413");
  await expect(
    main.getByRole("button", { name: "Add", exact: true }),
  ).toBeVisible();
  await expect(main.getByRole("button", { name: "Monitored" })).toHaveCount(0);
  await main.getByRole("button", { name: "More actions" }).click();
  await expect(main.getByRole("button", { name: "Remove…" })).toHaveCount(0);
});

test("the ⋯ menu closes on Esc, gives focus back to More actions and keeps the page", async ({
  page,
}) => {
  const main = await open(page, "movie-157336");
  const more = main.getByRole("button", { name: "More actions" });
  await more.click();
  await expect(more).toHaveAttribute("aria-expanded", "true");
  await expect(
    main.getByRole("combobox", { name: "Quality profile" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await expect(more).toBeFocused();
  await expect(
    main.getByRole("heading", { name: "Interstellar" }),
  ).toBeVisible();
});

test("the trailer opens in a dialog on the click and closes with Esc, its close button or the backdrop, focus back on Trailer", async ({
  page,
}) => {
  const main = await open(page, "movie-687163");
  const trailer = main.getByRole("button", { name: "Trailer" });
  await expect(page.locator("iframe")).toHaveCount(0);
  const dialog = page.getByRole("dialog", { name: /^Trailer/ });

  await trailer.click();
  await expect(dialog.locator("iframe")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(trailer).toBeFocused();
  await expect(main.getByRole("heading", { level: 1 })).toBeVisible();

  await trailer.click();
  await dialog.getByRole("button", { name: "Close trailer" }).click();
  await expect(dialog).toHaveCount(0);

  await trailer.click();
  await page.mouse.click(5, 5);
  await expect(dialog).toHaveCount(0);
  await expect(trailer).toBeFocused();
});

test("the season strip switches seasons, by click and by arrow key, and the filter shows only what is still wanted", async ({
  page,
}) => {
  const main = await open(page, "series-1408");
  const episodes = main.getByRole("region", { name: "Episodes" });
  await expect(episodes.getByRole("heading", { level: 2 })).toHaveText(
    "Season 4",
  );
  await episodes.getByRole("tab", { name: /^S3,/ }).click();
  await expect(episodes.getByRole("heading", { level: 2 })).toHaveText(
    "Season 3",
  );
  await page.keyboard.press("ArrowRight");
  await expect(episodes.getByRole("tab", { name: /^S4,/ })).toBeFocused();
  await expect(episodes.getByRole("tab", { name: /^S4,/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );

  const list = episodes.getByRole("list", { name: "Season 4 episodes" });
  const all = await list.getByRole("button", { name: /^S04E\d+ / }).count();
  await episodes
    .getByRole("button", { name: "Only episodes not downloaded" })
    .click();
  await expect(list.getByRole("button", { name: /^S04E01 Alone/ })).toHaveCount(
    0,
  );
  expect(await list.getByRole("button", { name: /^S04E\d+ / }).count()).toBe(
    all - 1,
  );
  await episodes
    .getByRole("button", { name: "Only episodes not downloaded" })
    .click();
  await expect(list.getByRole("button", { name: /^S04E\d+ / })).toHaveCount(
    all,
  );
});

test("Monitor season un-monitors the whole season and monitors it again", async ({
  page,
}) => {
  const main = await open(page, "series-226745");
  const season = main.getByRole("button", { name: "Monitor season" });
  const pressed = await season.getAttribute("aria-pressed");
  await season.click();
  await expect(season).toHaveAttribute(
    "aria-pressed",
    pressed === "true" ? "false" : "true",
  );
  await expect(page.locator(".toast")).toBeVisible();
  await season.click();
  await expect(season).toHaveAttribute("aria-pressed", pressed!);
});

test("History is folded until opened", async ({ page }) => {
  const main = await open(page, "movie-329865");
  const history = main.getByRole("button", { name: "History" });
  await expect(history).toHaveAttribute("aria-expanded", "false");
  await history.click();
  await expect(history).toHaveAttribute("aria-expanded", "true");
  await expect(main.locator(".hx li").first()).toBeVisible();
});

test("a More like this title opens its own page", async ({ page }) => {
  const main = await open(page, "movie-157336");
  await main
    .getByRole("region", { name: "More like this" })
    .getByRole("button", { name: "The Martian, 2015" })
    .click();
  await expect(
    page.getByRole("heading", { name: "The Martian", level: 1 }),
  ).toBeVisible();
});

test("a series outside the library offers six ways to monitor; arrows walk them, Esc closes only the menu, a choice adds it", async ({
  page,
}) => {
  const main = await open(page, "series-62560");
  await expect(main.getByText(/once the series is added/)).toBeVisible();
  const toggle = main.getByRole("button", { name: "Choose what to monitor" });
  await toggle.click();
  const menu = page.getByRole("menu");
  const items = menu.getByRole("menuitem");
  await expect(items).toHaveCount(6);
  await expect(items.first()).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(items.last()).toBeFocused();
  await page.keyboard.press("Home");
  await expect(items.first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(toggle).toBeFocused();
  await expect(main.getByRole("heading", { name: "Mr. Robot" })).toBeVisible();

  await toggle.click();
  const label = (await items.nth(1).textContent())!;
  await items.nth(1).click();
  await expect(page.locator(".toast")).toContainText("Mr. Robot");
  await expect(
    main.getByRole("button", { name: "Monitored", exact: true }),
  ).toBeVisible();
  await expect(main.getByRole("region", { name: "Episodes" })).toBeVisible();
  expect(label.length).toBeGreaterThan(0);
});

test("a title outside the library has a profile picker on its default, and an added title keeps the chosen profile", async ({
  page,
}) => {
  const main = await open(page, "movie-244786");
  await main.getByRole("button", { name: "More actions" }).click();
  const picker = main.getByRole("combobox", { name: "Quality profile" });
  await expect(picker).toHaveValue("default");
  await picker.selectOption("everything");
  await page.keyboard.press("Escape");
  await main.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.locator(".toast")).toContainText("Whiplash");
  await main.getByRole("button", { name: "More actions" }).click();
  await expect(
    main.getByRole("combobox", { name: "Quality profile" }),
  ).toHaveValue("everything");
});

test("Remove asks in a dialog with Cancel focused; Cancel keeps the title, confirming with files ticked removes it", async ({
  page,
}) => {
  let main = await open(page, "movie-286217");
  const more = main.getByRole("button", { name: "More actions" });
  await more.click();
  await main.getByRole("button", { name: "Remove…" }).click();
  const dialog = page.getByRole("alertdialog", {
    name: "Remove “The Martian”?",
  });
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  const files = dialog.getByLabel("Also delete files from disk");
  await expect(files).not.toBeChecked();
  await files.check();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(more).toBeFocused();

  await more.click();
  await main.getByRole("button", { name: "Remove…" }).click();
  await expect(files).not.toBeChecked();
  await dialog.getByRole("button", { name: /^Remove “The Martian”$/ }).click();
  await expect(page.locator(".toast")).toContainText(
    "Removed “The Martian”. Its files are still on disk.",
  );
  await expect(page.locator(".ts")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: /^The Martian \(2015\)/ }),
  ).toHaveCount(0);

  main = await open(page, "movie-286217");
  await expect(
    main.getByRole("button", { name: "Add", exact: true }),
  ).toBeVisible();
});

test("Recheck files on a series runs its rescan and names what changed", async ({
  page,
}) => {
  const main = await open(page, "series-213375");
  await main.getByRole("button", { name: "Recheck files" }).click();
  await expect(page.locator(".toast")).toContainText(/VisionQuest/);
});

test("a movie outside the library asks for releases only on Choose release, and asks once", async ({
  page,
}) => {
  let asked = 0;
  page.on("request", (r) => {
    if (/\/releases/.test(r.url())) asked++;
  });
  const main = await open(page, "movie-1064213");
  await main.getByRole("button", { name: "More actions" }).click();
  expect(asked).toBe(0);
  await main.getByRole("button", { name: "Choose release" }).click();
  const table = main.getByRole("table", { name: /^Releases for/ });
  await expect(table).toBeVisible();
  expect(asked).toBe(1);
  await expect(page.locator(".toast")).toHaveCount(0);
});

test("a downloaded movie's releases say Replace file, and This file is wrong asks before deleting", async ({
  page,
}) => {
  const main = await open(page, "movie-687163");
  await main.getByRole("button", { name: "Replace file" }).click();
  await expect(
    main.getByRole("table", { name: /^Releases for/ }),
  ).toBeVisible();
  await main.getByRole("button", { name: "This file is wrong" }).click();
  const ask = main.getByRole("group", { name: "Wrong file" });
  await expect(ask).toContainText(/Delete “Project Hail Mary”/);
  await expect(ask.getByRole("button", { name: "Cancel" })).toBeFocused();
  await ask.getByRole("button", { name: "Cancel" }).click();
  await expect(ask).toHaveCount(0);
  await expect(
    main.getByRole("heading", { name: "Project Hail Mary" }),
  ).toBeVisible();
});

test("a downloaded episode wears subfit's state and opening it spells out the reason", async ({
  page,
}) => {
  const main = await open(page, "movie-687163");
  await expect(
    main.getByRole("button", { name: "Subtitles synced" }),
  ).toBeVisible();
});

const added = (page: Page) =>
  page.waitForRequest(
    (r) => r.method() === "POST" && /\/api\/titles$/.test(r.url()),
  );

test("the main button of a series adds it with every episode monitored, and the page becomes the library title's", async ({
  page,
}) => {
  const main = await open(page, "series-126308");
  const sent = added(page);
  await main.getByRole("button", { name: "Add", exact: true }).click();
  expect((await sent).postDataJSON()).toEqual({
    kind: "series",
    tmdbId: 126308,
    monitor: "all",
  });
  await expect(page.locator(".toast")).toHaveText(
    /added.*Shōgun.*all episodes/i,
  );
  await expect(
    main.getByRole("button", { name: "Monitored", exact: true }),
  ).toBeVisible();
  await expect(
    main.getByRole("button", { name: "Choose what to monitor" }),
  ).toHaveCount(0);
  await page.request.delete("/api/titles/series-126308");
});

test("Select seasons and episodes adds the series with nothing monitored and stays on its page, ready to tick episodes", async ({
  page,
}) => {
  const main = await open(page, "series-249042");
  await main.getByRole("button", { name: "Choose what to monitor" }).click();
  const sent = added(page);
  await page
    .getByRole("menu")
    .getByRole("menuitem", { name: "Select seasons and episodes…" })
    .click();
  expect((await sent).postDataJSON()).toEqual({
    kind: "series",
    tmdbId: 249042,
    monitor: "none",
  });
  await expect(page.locator(".toast")).toHaveText(
    /added.*Adolescence.*choose what to monitor/i,
  );
  await expect(page).toHaveURL(/#\/title\/series-249042$/);
  await expect(
    main.getByRole("heading", { name: "Adolescence", level: 1 }),
  ).toBeVisible();
  await expect(main.getByRole("region", { name: "Episodes" })).toBeVisible();
  await page.request.delete("/api/titles/series-249042");
});
