import { rels } from "../src/fixtures";
import { outside, reshape, serveQueue } from "./reshape";
import { expect, go, test, type Page } from "./fixtures";

const library = (page: Page) =>
  page.getByRole("list", { name: "Library titles" });

async function fromGrid(page: Page, name: RegExp) {
  await go(page, "#/grid");
  await library(page).getByRole("button", { name }).first().click();
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { level: 1 })).toBeVisible();
  return main;
}

test("a cut overview offers More and Less; one that fits has no button", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await reshape(page, /\/api\/titles\/series-1408$/, (t) => ({
    ...t,
    overview: Array.from({ length: 40 }, () => String(t.overview)).join(" "),
  }));
  await go(page, "#/title/series-1408");
  const main = page.getByRole("main");
  const more = main.getByRole("button", { name: "More", exact: true });
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await more.click();
  const less = main.getByRole("button", { name: "Less", exact: true });
  await expect(less).toHaveAttribute("aria-expanded", "true");
  await less.click();
  await expect(more).toHaveAttribute("aria-expanded", "false");

  await go(page, "#/title/movie-687163");
  await expect(
    page.getByRole("main").getByText(/^A lone astronaut/),
  ).toBeVisible();
  await expect(
    page.getByRole("main").getByRole("button", { name: "More", exact: true }),
  ).toHaveCount(0);
});

test("with nothing moving the Activity link has no badge; coming back from Health checks again", async ({
  page,
}) => {
  await serveQueue(page, {
    downloads: [
      {
        id: "c",
        titleId: "movie-335984",
        titleName: "Blade Runner 2049",
        releaseName: "x",
        state: "queued",
        percent: 0,
        bytesDone: 0,
        bytesTotal: 1,
        stalled: false,
        bytesPerSecond: 0,
      },
    ],
  });
  let checks = 0;
  page.on("request", (r) => {
    if (/\/api\/health$/.test(r.url())) checks++;
  });
  await go(page, "#/grid");
  const nav = page.getByRole("navigation", { name: "Pages" });
  await expect(nav.getByRole("link", { name: "Activity" })).toHaveText("");
  await expect.poll(() => checks).toBeGreaterThan(0);
  const before = checks;
  await nav.getByRole("link", { name: "Health" }).click();
  await page.getByRole("button", { name: "Close" }).click();
  await expect.poll(() => checks).toBeGreaterThan(before + 1);
});

test("a typed #/explore is the current place; Library from it after the wall shows the library, and from the grid steps back", async ({
  page,
}) => {
  const places = page.getByRole("group", { name: "Show" });
  const current = () =>
    places
      .getByRole("button")
      .evaluateAll((bs) =>
        bs
          .filter((b) => b.getAttribute("aria-current") === "page")
          .map((b) => b.textContent),
      );
  await go(page, "#/explore");
  await expect(
    page.getByRole("heading", { name: "Trending this week" }),
  ).toBeVisible();
  expect(await current()).toEqual(["Explore"]);

  await page.getByRole("link", { name: "marquee, home" }).click();
  await expect(page.locator(".app")).toHaveAttribute("data-screen", "front");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#\/explore$/);
  await places.getByRole("button", { name: /^library/i }).click();
  await expect(page).toHaveURL(/#\/grid$/);
  await expect(page.locator(".app")).toHaveAttribute("data-screen", "grid");

  await places.getByRole("button", { name: /^explore/i }).click();
  await expect(page).toHaveURL(/#\/explore$/);
  await places.getByRole("button", { name: /^library/i }).click();
  await expect(page).toHaveURL(/#\/grid$/);
  await page.goBack();
  await expect(page).not.toHaveURL(/#\/explore$/);
});

test("filters too narrow say so and Clear filters brings titles back; release starts out to stream and stays out of the address", async ({
  page,
}) => {
  await page.route(/\/api\/discover/, async (r) => {
    const q = new URL(r.request().url()).searchParams;
    if (q.get("decade"))
      return r.fulfill({ json: { results: [], page: 1, totalPages: 0 } });
    return r.fallback();
  });
  await go(page, "#/explore/discover?decade=1950&minScore=8");
  await expect(page.getByText("No titles match these filters.")).toBeVisible();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page).toHaveURL(/#\/explore\/discover$/);
  const results = page.getByRole("list", { name: "Discover results" });
  await expect(results.getByRole("button").first()).toBeVisible();

  const release = page.getByRole("combobox", { name: /, Release$/ });
  await expect(release).toHaveText(/Streaming now/);
  await expect(release).not.toHaveAttribute("data-set");
  await release.click();
  await expect(
    page.getByRole("listbox", { name: "Release" }).getByRole("option"),
  ).toHaveText(["Streaming now", "Coming soon"]);
  await page.getByRole("option", { name: "Coming soon" }).click();
  await expect(page).toHaveURL(/#\/explore\/discover\?release=upcoming$/);
  await expect(release).toHaveAttribute("data-set");
});

test("a title marked earlier says so on its page and offers Undo", async ({
  page,
}) => {
  await reshape(page, /\/api\/titles\/movie-1233413\/about$/, (a) => ({
    ...a,
    notInterested: true,
  }));
  await page.route(/\/api\/titles\/movie-1233413\/not-interested$/, (r) =>
    r.fulfill({ status: 204 }),
  );
  await go(page, "#/title/movie-1233413");
  const main = page.getByRole("main");
  await expect(main.getByText(/not interested/i).first()).toBeVisible();
  await main.getByRole("button", { name: "More actions" }).click();
  await expect(
    main.getByRole("button", { name: "Not interested" }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");
  await main.getByRole("button", { name: "Undo" }).click();
  await main.getByRole("button", { name: "More actions" }).click();
  await expect(
    main.getByRole("button", { name: "Not interested" }),
  ).toBeVisible();
});

test("arrow keys inside the More menu or the Remove question, or with a modifier, do not step to the next title", async ({
  page,
}) => {
  const main = await fromGrid(page, /^Project Hail Mary/);
  const url = page.url();
  await page.keyboard.press("Alt+ArrowRight");
  await page.keyboard.press("Meta+ArrowRight");
  expect(page.url()).toBe(url);

  const more = main.getByRole("button", { name: "More actions" });
  await more.click();
  await main.getByRole("button", { name: "Remove…" }).focus();
  await page.keyboard.press("ArrowRight");
  expect(page.url()).toBe(url);
  await main.getByRole("button", { name: "Remove…" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Cancel" })
    .focus();
  await page.keyboard.press("ArrowRight");
  expect(page.url()).toBe(url);
});

test("with the trailer open the arrow keys do not step, and Esc closes it on the page; then they step", async ({
  page,
}) => {
  await reshape(page, /\/api\/titles\/movie-687163\/about$/, (a) => ({
    ...a,
    trailerKey: "abc123",
  }));
  const main = await fromGrid(page, /^Project Hail Mary/);
  const url = page.url();
  await main.getByRole("button", { name: "Trailer" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowLeft");
  expect(page.url()).toBe(url);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(page.url()).toBe(url);
  await page.keyboard.press("ArrowRight");
  await expect(page).not.toHaveURL(url);
});

test("a title opened from More like this steps through those titles", async ({
  page,
}) => {
  const main = await fromGrid(page, /^House/);
  const similar = main
    .getByRole("region", { name: "More like this" })
    .getByRole("button");
  await expect(similar.nth(1)).toBeVisible();
  const names = await similar.evaluateAll((bs) =>
    bs.map((b) => b.getAttribute("aria-label") ?? b.textContent ?? ""),
  );
  await similar.first().click();
  await expect(
    main.getByRole("button", { name: /^Previous title/ }),
  ).toHaveCount(0);
  await expect(
    main.getByRole("button", { name: /^Next title/ }),
  ).toHaveAccessibleName(`Next title: ${names[1].split(",")[0]}`);
});

test("a movie outside the library keeps one Add button; a series' monitor menu opens on ArrowDown and closes by Esc, its toggle or a click outside", async ({
  page,
}) => {
  await go(page, "#/title/movie-1233413");
  let main = page.getByRole("main");
  await expect(
    main.getByRole("button", { name: "Add", exact: true }),
  ).toBeVisible();
  await expect(
    main.getByRole("button", { name: "Choose what to monitor" }),
  ).toHaveCount(0);

  await go(page, "#/title/series-1396");
  main = page.getByRole("main");
  const toggle = main.getByRole("button", { name: "Choose what to monitor" });
  await toggle.focus();
  await page.keyboard.press("ArrowDown");
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem").first()).toBeFocused();
  await toggle.focus();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(page).toHaveURL(/#\/title\/series-1396$/);

  await toggle.click();
  await toggle.click();
  await expect(menu).toHaveCount(0);
  await toggle.click();
  await main.getByRole("heading", { level: 1 }).click();
  await expect(menu).toHaveCount(0);
});

test("Esc on the releases of a title not yet added gives focus back to More actions", async ({
  page,
}) => {
  await page.route(/\/releases$/, (r) => r.fulfill({ json: rels }));
  await outside(page, "movie-438631");
  await go(page, "#/title/movie-438631");
  const main = page.getByRole("main");
  const more = main.getByRole("button", { name: "More actions" });
  await more.click();
  await main.getByRole("button", { name: "Choose release" }).click();
  await expect(
    main.getByRole("table", { name: /^Releases for/ }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(more).toBeFocused();
});

test("a cell on disk wears no glyph or bar; a downloading one fills its ring and draws the byte bar", async ({
  page,
}) => {
  await reshape(page, /\/api\/wall(\?|$)/, (w) => ({
    ...w,
    items: (w.items as { title: { id: string } }[]).map((i) =>
      i.title.id === "movie-157336"
        ? {
            ...i,
            title: {
              ...i.title,
              badge: {
                state: "downloading",
                label: "Downloading 40%",
                percent: 40,
              },
            },
          }
        : i,
    ),
  }));
  await go(page, "#/grid");
  const on = library(page).getByRole("button", {
    name: "Project Hail Mary (2026), Downloaded",
  });
  await expect(on).toBeVisible();
  await expect(on.locator(".cell-dot, .meter")).toHaveCount(0);
  const moving = library(page).getByRole("button", {
    name: /^Interstellar \(2014\), Downloading/,
  });
  await expect(moving.locator(".cell-dot")).toHaveAttribute(
    "data-state",
    "downloading",
  );
  await expect(moving.locator(".state-dot")).toHaveAttribute(
    "style",
    /--p: ?\d+/,
  );
  await expect(moving.locator(".meter i")).toHaveAttribute(
    "style",
    /width: \d+(\.\d+)?%/,
  );
});

test("the search count lands in a status region already there, and the Posters and Library regions are named", async ({
  page,
}) => {
  await go(page, "");
  await expect(page.getByRole("region", { name: "Posters" })).toBeVisible();
  await go(page, "#/grid");
  await expect(page.getByRole("region", { name: "Library" })).toBeVisible();
  const handles = await page.getByRole("status").elementHandles();
  await page.getByRole("searchbox").fill("dune");
  const said = page.getByRole("status").filter({ hasText: /^\d+ results?$/ });
  await expect(said).toHaveCount(1);
  const id = await said.evaluate((el) => {
    el.setAttribute("data-said", "1");
    return true;
  });
  expect(id).toBe(true);
  const marked = await Promise.all(
    handles.map((h) =>
      h.evaluate((el) => (el as Element).hasAttribute("data-said")),
    ),
  );
  expect(marked).toContain(true);
});

test("on a phone the release table keeps its headers, with no sort buttons in them", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route(/\/releases$/, (r) => r.fulfill({ json: rels }));
  await outside(page, "movie-438631");
  await go(page, "#/title/movie-438631");
  const main = page.getByRole("main");
  await main.getByRole("button", { name: "More actions" }).click();
  await main.getByRole("button", { name: "Choose release" }).click();
  const headers = main
    .getByRole("table", { name: /^Releases for/ })
    .getByRole("columnheader");
  await expect(headers.filter({ hasText: "Size" })).toBeVisible();
  await expect(headers.getByRole("button")).toHaveCount(0);
});

test("a marquee with no token has nothing to forget", async ({ page }) => {
  await go(page, "#/health");
  await expect(
    page.getByRole("heading", { name: "Health", level: 1 }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /forget on this device/i }),
  ).toHaveCount(0);
});

test("picking a release moves focus to its Queued mark, and dismissing the toast gives focus back to it", async ({
  page,
}) => {
  await page.route(/\/releases$/, (r) => r.fulfill({ json: rels }));
  await page.route(/\/releases\/[^/]+\/grab$/, (r) =>
    r.fulfill({
      status: 202,
      json: {
        id: "dl-x",
        titleId: "movie-438631",
        titleName: "Dune",
        releaseName: "Dune.2021.2160p.WEB-DL",
        state: "queued",
        percent: 0,
        bytesDone: 0,
        bytesTotal: 1,
        stalled: false,
        bytesPerSecond: 0,
      },
    }),
  );
  await outside(page, "movie-438631");
  await go(page, "#/title/movie-438631");
  const main = page.getByRole("main");
  await main.getByRole("button", { name: "More actions" }).click();
  await main.getByRole("button", { name: "Choose release" }).click();
  await main
    .getByRole("button", { name: "Download Dune.2021.2160p.WEB-DL" })
    .click();
  const mark = main.getByText("Queued", { exact: true });
  await expect(mark).toBeFocused();
  await page.locator(".toast").getByRole("button", { name: "Dismiss" }).click();
  await expect(mark).toBeFocused();
});
