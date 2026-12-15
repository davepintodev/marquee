import { expect, go, test, type Page } from "./fixtures";
import { servers } from "./servers";

async function settle(page: Page) {
  await page.waitForLoadState("networkidle");
  await expect(page.locator(".skeleton, [aria-busy='true']")).toHaveCount(0);
}

async function fits(page: Page, where: string) {
  await settle(page);
  const wide = await page.evaluate(() =>
    [
      document.documentElement,
      document.body,
      ...document.querySelectorAll<HTMLElement>(".ts, .page-layer"),
    ]
      .filter((el) => el.scrollWidth > el.clientWidth)
      .map(
        (el) =>
          `${el.tagName.toLowerCase()}.${el.className}: ${el.scrollWidth} > ${el.clientWidth}`,
      ),
  );
  expect(wide, `${where} scrolls sideways`).toEqual([]);

  const images = page.locator("img:visible");
  await expect
    .poll(
      () =>
        images.evaluateAll(
          (imgs) =>
            imgs.filter((i) => !(i as HTMLImageElement).complete).length,
        ),
      { message: `${where}: images still loading` },
    )
    .toBe(0);
  const broken = await images.evaluateAll((imgs) =>
    imgs
      .filter((i) => (i as HTMLImageElement).naturalWidth === 0)
      .map((i) => (i as HTMLImageElement).currentSrc || i.outerHTML),
  );
  expect(broken, `${where} has broken images`).toEqual([]);
}

async function escCloses(page: Page, dialog: ReturnType<Page["getByRole"]>) {
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
}

test("the front wall", async ({ page }) => {
  await go(page, "");
  await expect(page.locator(".ptile img").first()).toBeVisible();
  await fits(page, "wall");
});

test("the library grid, its kind chips and the state filter menu", async ({
  page,
}) => {
  await go(page, "#/grid");
  await expect(page.locator(".cell img").first()).toBeVisible();
  await fits(page, "grid");

  for (const kind of ["Movies", "Series"]) {
    const chip = page.getByRole("button", {
      name: new RegExp(`^${kind}, `),
    });
    await chip.click();
    await fits(page, `grid ${kind}`);
    await chip.click();
  }

  await page.getByRole("combobox", { name: /^State:/ }).click();
  const menu = page.getByRole("listbox");
  await expect(menu).toBeVisible();
  await fits(page, "grid state menu");
  await escCloses(page, menu);
});

test("search opens its panel and Esc closes it", async ({ page }) => {
  await go(page, "#/grid");
  await page.getByRole("searchbox").fill("dune");
  const results = page.getByRole("list", { name: "Results" });
  await expect(results.getByRole("button").first()).toBeVisible();
  await fits(page, "search panel");
  await page.keyboard.press("Escape");
  await expect(results).toHaveCount(0);
});

test("Explore, its shelves and Discover with each filter list", async ({
  page,
}) => {
  await go(page, "#/explore");
  await expect(page.locator(".shelf").first()).toBeVisible();
  await fits(page, "explore");

  await go(page, "#/explore/discover");
  await expect(page.locator(".cell, .disc-grid img").first()).toBeVisible();
  await fits(page, "discover");
  const filters = page.locator(".discover [aria-haspopup]");
  const n = await filters.count();
  expect(n).toBeGreaterThan(0);
  for (let i = 0; i < n; i++) {
    await filters.nth(i).click();
    const list = page.getByRole("listbox");
    await fits(page, `discover filter ${i}`);
    await escCloses(page, list);
  }
});

async function holdIcon(page: Page, name: string, text: string) {
  const button = page.getByRole("button", { name, exact: true });
  await expect(button).toHaveText("");
  await button.dispatchEvent("pointerdown", { pointerType: "touch" });
  const tip = page.locator(".tip:visible");
  await expect(tip).toHaveText(text);
  await button.dispatchEvent("pointerup", { pointerType: "touch" });
  await button.dispatchEvent("click");
  await expect(tip).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tip).toHaveCount(0);
  await expect(button).toBeVisible();
}

test("Activity", async ({ page }) => {
  await go(page, "#/activity");
  await expect(
    page.getByRole("heading", { name: "Downloading" }),
  ).toBeVisible();
  await fits(page, "activity");
  await holdIcon(page, "Pause all downloads", "Pause all downloads");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("heading", { name: "Downloading" })).toHaveCount(
    0,
  );
});

test("Health with its details and problems unfolded", async ({ page }) => {
  await go(page, "#/health");
  await expect(page.getByRole("heading", { name: "Health" })).toBeVisible();
  await fits(page, "health");
  await holdIcon(page, "TMDB, OK", "OK");
  await page.getByRole("button", { name: /show details/i }).click();
  await fits(page, "health details");
  await page.getByRole("button", { name: "Show problems" }).click();
  await expect(
    page.getByRole("button", { name: "Hide problems" }),
  ).toBeVisible();
  await fits(page, "health problems");
});

test("Settings, each group on its rail and the profile pages", async ({
  page,
}) => {
  await go(page, "#/settings");
  await expect(
    page.getByRole("heading", { level: 1, name: "Settings" }),
  ).toBeVisible();
  await holdIcon(page, "Replace AIOStreams manifest URL", "Replace");
  await page
    .getByRole("button", { name: "Replace AIOStreams manifest URL" })
    .click();
  await holdIcon(page, "Cancel AIOStreams manifest URL", "Cancel");
  await page
    .getByRole("button", { name: "Cancel AIOStreams manifest URL" })
    .click();
  const source = "Set by the server (MARQUEE_TMDB_KEY)";
  await holdIcon(page, source, source);
  const rail = page
    .getByRole("navigation", { name: "Settings sections" })
    .getByRole("button");
  const groups = await rail.count();
  expect(groups).toBeGreaterThan(1);
  for (let i = 0; i < groups; i++) {
    await rail.nth(i).click();
    await fits(page, `settings group ${i}`);
  }

  await holdIcon(page, "New profile", "New profile");
  const add = page.getByRole("button", { name: "New profile" });
  await add.click();
  const fresh = page.getByRole("region", { name: "New profile" });
  await expect(fresh.getByLabel("Name")).toBeFocused();
  await expect(fresh.getByLabel("Start from")).toHaveValue("default");
  await expect(
    fresh.getByRole("switch", { name: /^Accept / }).first(),
  ).toBeChecked();
  await fits(page, "new profile");
  await fresh.getByLabel("Name").fill("draft");
  await page.keyboard.press("Escape");
  const ask = page.getByRole("group", { name: "Discard unsaved changes?" });
  await expect(ask).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(ask).toHaveCount(0);
  await expect(fresh.getByLabel("Name")).toHaveValue("draft");
  await fresh.getByRole("button", { name: "Cancel" }).click();
  await expect(ask).toHaveCount(0);
  await expect(add).toBeFocused();

  await go(page, "#/settings/profile/default");
  await expect(page.getByRole("region", { name: "default" })).toBeVisible();
  await fits(page, "profile default");
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/#\/settings$/);
});

test("a movie's page, its menu, releases, Remove and Trailer dialogs", async ({
  page,
}) => {
  await go(page, "#/title/movie-693134");
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { level: 1 })).toBeVisible();
  await fits(page, "movie page");

  await main.getByRole("button", { name: "More actions" }).click();
  await fits(page, "movie menu");
  await main.getByRole("button", { name: "Remove…" }).click();
  await escCloses(page, page.getByRole("alertdialog"));
  await expect(main.getByRole("heading", { level: 1 })).toBeVisible();

  await main.getByRole("button", { name: "Trailer" }).click();
  await escCloses(page, page.getByRole("dialog", { name: /^Trailer/ }));

  await main.getByRole("button", { name: "History" }).click();
  await fits(page, "movie history");
});

test("a series' page, each season tab and an open episode", async ({
  page,
}) => {
  await go(page, "#/title/series-1408");
  const main = page.getByRole("main");
  await expect(
    main.getByRole("heading", { name: "House", level: 1 }),
  ).toBeVisible();
  await fits(page, "series page");
  const tabs = main.getByRole("tab");
  const n = await tabs.count();
  expect(n).toBeGreaterThan(1);
  for (let i = 0; i < n; i++) {
    await tabs.nth(i).click();
    await fits(page, `series season tab ${i}`);
  }
  await main.getByRole("tab", { name: /^S4,/ }).click();
  const episode = main.getByRole("button", { name: /S04E02 Big Baby/ });
  await episode.click();
  await expect(episode).toHaveAttribute("aria-expanded", "true");
  await fits(page, "open episode");
  await page.keyboard.press("Escape");
  await expect(episode).toHaveAttribute("aria-expanded", "false");
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("heading", { name: "House", level: 1 }),
  ).toHaveCount(0);
});

test("a title outside the library and its add menu", async ({ page }) => {
  await go(page, "#/title/series-1396");
  const main = page.getByRole("main");
  await expect(
    main.getByRole("heading", { name: "Breaking Bad", level: 1 }),
  ).toBeVisible();
  await fits(page, "title outside library");
  await main.getByRole("button", { name: "Choose what to monitor" }).click();
  const menu = page.getByRole("menu");
  await fits(page, "add menu");
  await escCloses(page, menu);
});

test("a person from a title's cast", async ({ page }) => {
  await go(page, "#/title/movie-693134");
  await page
    .getByRole("list", { name: "Cast" })
    .getByRole("button")
    .first()
    .click();
  await expect(page.getByRole("heading", { name: "Known for" })).toBeVisible();
  await fits(page, "person");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("heading", { name: "Known for" })).toHaveCount(0);
  await expect(page.getByRole("list", { name: "Cast" })).toBeVisible();
});

test("a person's biography dialog", async ({ page }) => {
  await go(page, "#/person/1001");
  await expect(
    page.getByRole("heading", { name: "Ryan Gosling", level: 1 }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Read more" }).click();
  const bio = page.getByRole("dialog", { name: "About Ryan Gosling" });
  await expect(bio).toBeVisible();
  await fits(page, "person biography");
  await escCloses(page, bio);
  await expect(page.getByRole("button", { name: "Read more" })).toBeFocused();
});

test("the profile editor's chip suggestions and the Delete question", async ({
  page,
}, info) => {
  const name = `smoke-${info.project.name}`;
  await go(page, "#/settings/new-profile");
  const fresh = page.getByRole("region", { name: "New profile" });
  await fresh.getByLabel("Name").fill(name);
  await fresh.getByLabel("Start from").selectOption("everything");
  await expect(fresh.getByLabel("Name")).toHaveValue(name);
  await fits(page, "new profile started from another");

  const reject = fresh.getByRole("combobox", { name: "Add a reject tag" });
  await reject.fill("d");
  const suggestions = page.getByRole("listbox");
  await expect(suggestions.first()).toBeVisible();
  await fits(page, "reject tag suggestions");
  await page.keyboard.press("Escape");
  await expect(suggestions).toHaveCount(0);
  await expect(fresh).toBeVisible();
  await reject.fill("");

  const subs = fresh.getByRole("combobox", { name: /subtitle language/i });
  await subs.fill("span");
  const languages = page.getByRole("listbox", { name: /Subtitle/ });
  await expect(languages).toBeVisible();
  await fits(page, "subtitle language suggestions");
  await subs.press("Escape");
  await expect(languages).toBeHidden();
  await expect(fresh).toBeVisible();
  await subs.fill("");

  await fresh.getByRole("button", { name: "Save profile" }).click();
  const saved = page.getByRole("region", { name });
  await saved.getByRole("button", { name: "Delete profile" }).click();
  const ask = page.getByRole("alertdialog", { name: `Delete ${name}?` });
  await fits(page, "delete profile question");
  await escCloses(page, ask);
  await expect(saved).toBeVisible();

  await saved.getByRole("button", { name: "Delete profile" }).click();
  await ask.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByText(`Deleted profile ${name}`)).toBeVisible();
});

test("a downloaded movie's wrong-file question", async ({ page }) => {
  await go(page, "#/title/movie-687163");
  const main = page.getByRole("main");
  await main.getByRole("button", { name: "Replace file" }).click();
  // The releases arriving push the button down; a click aimed before then lands on a row.
  await expect(
    main.getByRole("table", { name: /^Releases for/ }),
  ).toBeVisible();
  await main.getByRole("button", { name: "This file is wrong" }).click();
  const ask = main.getByRole("group", { name: "Wrong file" });
  await expect(ask).toBeVisible();
  await fits(page, "wrong file question");
  await escCloses(page, ask);
  await expect(main.getByRole("heading", { level: 1 })).toBeVisible();
});

test("Activity's cancel-all question", async ({ page }) => {
  await go(page, "#/activity");
  await page
    .getByRole("button", { name: "Cancel all downloads of Friends" })
    .click();
  const ask = page.getByRole("group", {
    name: "Cancel all downloads of Friends",
  });
  await fits(page, "cancel all question");
  await escCloses(page, ask);
  await expect(
    page.getByRole("heading", { name: "Downloading" }),
  ).toBeVisible();
});

test.describe("a marquee with an API token", () => {
  test.use({ baseURL: `http://${servers.locked}` });
  test.beforeEach(({ errors }) => errors.allow(401, /\/api\//));

  test("the lock screen, then the Settings Forget on this device question", async ({
    page,
  }) => {
    await go(page, "#/settings");
    const locked = page.getByRole("heading", {
      name: "This marquee is locked",
    });
    await expect(locked).toBeVisible();
    await fits(page, "lock screen");
    await page.keyboard.press("Escape");
    await expect(locked).toBeVisible();

    await page.getByLabel(/api token/i).fill(servers.token);
    await page.getByRole("button", { name: "Unlock" }).click();
    await expect(
      page.getByRole("heading", { name: "Settings", level: 1 }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Server", exact: true }).click();
    await page.getByRole("button", { name: /forget on this device/i }).click();
    const keep = page.getByRole("button", { name: "Keep it" });
    await expect(keep).toBeVisible();
    await fits(page, "forget question");
    await page.keyboard.press("Escape");
    await expect(keep).toHaveCount(0);
    await expect(
      page.getByRole("heading", { name: "Settings", level: 1 }),
    ).toBeVisible();
  });
});
