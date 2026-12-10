import { expect, test, type Page } from "./fixtures";

// Every screen, tab, menu and dialog the fake can reach, at the project's
// width: nothing scrolls sideways, no image is broken, Esc closes each layer.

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

async function go(page: Page, hash: string) {
  // A navigation that only changes the hash keeps the old page's state.
  await page.goto("about:blank");
  await page.goto(`/${hash}`);
}

async function escCloses(page: Page, dialog: ReturnType<Page["getByRole"]>) {
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
}

for (const theme of ["dark", "light"] as const) {
  test.describe(`${theme} theme`, () => {
    test.use({ colorScheme: theme });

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

    test("Activity", async ({ page }) => {
      await go(page, "#/activity");
      await expect(
        page.getByRole("heading", { name: "Downloading" }),
      ).toBeVisible();
      await fits(page, "activity");
      await page.keyboard.press("Escape");
      await expect(
        page.getByRole("heading", { name: "Downloading" }),
      ).toHaveCount(0);
    });

    test("Health with its details and problems unfolded", async ({ page }) => {
      await go(page, "#/health");
      await expect(page.getByRole("heading", { name: "Health" })).toBeVisible();
      await fits(page, "health");
      await page.getByRole("button", { name: /show details/i }).click();
      await fits(page, "health details");
      const problems = page.getByRole("button", { name: /show problems/i });
      if (await problems.count()) {
        await problems.click();
        await fits(page, "health problems");
      }
    });

    test("Settings, each group on its rail and the profile pages", async ({
      page,
    }) => {
      await go(page, "#/settings");
      await expect(
        page.getByRole("heading", { level: 1, name: "Settings" }),
      ).toBeVisible();
      const rail = page
        .getByRole("navigation", { name: "Settings sections" })
        .getByRole("button");
      const groups = await rail.count();
      expect(groups).toBeGreaterThan(1);
      for (let i = 0; i < groups; i++) {
        await rail.nth(i).click();
        await fits(page, `settings group ${i}`);
      }

      await go(page, "#/settings/new-profile");
      await expect(
        page.getByRole("region", { name: "New profile" }),
      ).toBeVisible();
      await fits(page, "new profile");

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
      await go(page, "#/title/series-95396");
      const main = page.getByRole("main");
      await expect(main.getByRole("heading", { level: 1 })).toBeVisible();
      await fits(page, "title outside library");
      const toggle = main.getByRole("button", {
        name: /ways to monitor|more ways/i,
      });
      if (await toggle.count()) {
        await toggle.click();
        const menu = page.getByRole("menu");
        await fits(page, "add menu");
        await escCloses(page, menu);
      }
    });

    test("a person from a title's cast", async ({ page }) => {
      await go(page, "#/title/movie-693134");
      await page
        .getByRole("list", { name: "Cast" })
        .getByRole("button")
        .first()
        .click();
      await expect(
        page.getByRole("heading", { name: "Known for" }),
      ).toBeVisible();
      await fits(page, "person");
      await page.keyboard.press("Escape");
      await expect(
        page.getByRole("heading", { name: "Known for" }),
      ).toHaveCount(0);
      await expect(page.getByRole("list", { name: "Cast" })).toBeVisible();
    });

    test("a downloaded movie's wrong-file question", async ({ page }) => {
      await go(page, "#/title/movie-687163");
      const main = page.getByRole("main");
      await main.getByRole("button", { name: "Replace file" }).click();
      await main.getByRole("button", { name: "This file is wrong" }).click();
      const ask = main.getByRole("group", { name: "Wrong file" });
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
  });
}
