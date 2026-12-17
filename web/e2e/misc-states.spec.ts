import { rels } from "../src/fixtures";
import { reshape, serveQueue } from "./reshape";
import { chooseRelease, expect, go, test, type Page } from "./fixtures";
import { settled } from "./stream";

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

test("with nothing moving the Activity link has no badge; Health checks once and coming back reads its answer", async ({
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
  await expect.poll(() => checks).toBe(before + 1);
  await page.getByRole("button", { name: "Close" }).click();
  await expect(page).toHaveURL(/#\/grid$/);
  await settled(page);
  expect(checks).toBe(before + 1);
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
  const main = await chooseRelease(page);
  await expect(
    main.getByRole("table", { name: /^Releases for/ }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(
    main.getByRole("button", { name: "More actions" }),
  ).toBeFocused();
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
  const main = await chooseRelease(page);
  const headers = main
    .getByRole("table", { name: /^Releases for/ })
    .getByRole("columnheader");
  await expect(headers.filter({ hasText: "Size" })).toBeVisible();
  await expect(headers.getByRole("button")).toHaveCount(0);
});

test("a marquee with no token has nothing to forget", async ({ page }) => {
  await go(page, "#/settings");
  await expect(
    page.getByRole("heading", { name: "Settings", level: 1 }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Server", exact: true }).click();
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
        titleId: "movie-1233413",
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
  const main = await chooseRelease(page);
  await main
    .getByRole("button", { name: "Download Dune.2021.2160p.WEB-DL" })
    .click();
  const mark = main.getByText("Queued", { exact: true });
  await expect(mark).toBeFocused();
  await page.locator(".toast").getByRole("button", { name: "Dismiss" }).click();
  await expect(mark).toBeFocused();
});

test("arrow keys in the release list move its cursor and the page stays; on the page they step", async ({
  page,
}) => {
  const main = await fromGrid(page, /^Project Hail Mary/);
  await main
    .getByRole("button", { name: /^Project Hail Mary, .*\. Releases$/ })
    .click();
  const table = main.getByRole("table", { name: /^Releases for/ });
  await expect(table).toBeVisible();
  const url = page.url();
  await table.getByRole("button").first().focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowLeft");
  expect(page.url()).toBe(url);
  await expect(main.getByRole("heading", { level: 1 })).toHaveText(
    "Project Hail Mary",
  );

  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await page.keyboard.press("ArrowRight");
  await expect(main.getByRole("heading", { level: 1 })).not.toHaveText(
    "Project Hail Mary",
  );
});

test("a click on a poster, on its art or its state glyph, opens the title", async ({
  page,
}) => {
  await go(page, "#/grid");
  const cell = library(page)
    .getByRole("button", { name: /^Blade Runner 2049 \(2017\), Not found/ })
    .first();
  const heading = page
    .getByRole("main")
    .getByRole("heading", { name: "Blade Runner 2049", level: 1 });
  for (const part of [".cell-art", ".cell-dot"]) {
    await cell.locator(part).click();
    await expect(heading).toBeVisible();
    await page.getByRole("main").getByRole("button", { name: "Back" }).click();
    await expect(heading).toHaveCount(0);
  }
  await expect(page.locator(".tip:not([hidden])")).toHaveCount(0);
});

async function houseWithAlone(page: Page) {
  const asked: string[] = [];
  await page.route(/\/releases(\?|$)/, (r) => {
    asked.push(r.request().url());
    return r.fulfill({ json: { candidates: [], dropped: [] } });
  });
  await go(page, "#/title/series-1408");
  const main = page.getByRole("main");
  const alone = main.getByRole("button", { name: /^S04E01 Alone/ });
  await alone.click();
  await expect(main.getByText(/No releases for/)).toBeVisible();
  const filter = main.getByRole("button", {
    name: "Only episodes not downloaded",
  });
  return { main, alone, filter, asked };
}

test("a row the filter hides is closed, so Esc then leaves the page", async ({
  page,
}) => {
  const { alone, filter } = await houseWithAlone(page);
  await filter.click();
  await expect(alone).toHaveCount(0);
  await page.locator("body").focus();
  await page.keyboard.press("Escape");
  await expect(page).not.toHaveURL(/#\/title\/series-1408$/);
});

test("clearing the filter shows the row it hid shut, without asking for releases again", async ({
  page,
}) => {
  const { alone, filter, asked } = await houseWithAlone(page);
  await filter.click();
  await expect(alone).toHaveCount(0);
  await filter.click();
  await expect(alone).toHaveAttribute("aria-expanded", "false");
  expect(asked).toHaveLength(1);
});

test("a downloaded episode shows its file's marks, size and pick on the row", async ({
  page,
}) => {
  await go(page, "#/title/series-1408");
  await page.getByRole("tab", { name: /^S1, season 1/ }).click();
  const row = page.getByRole("main").getByRole("button", {
    name: /^S01E01 Pilot, 1080p, BluRay, DTS-HD, [\d.]+ GB, marquee’s pick\. Releases$/,
  });
  await expect(row.locator(".fmt")).toHaveText(["1080p", "BluRay", "DTS-HD"]);
  await expect(row).toContainText(/[\d.]+ GB/);
  await row.click();
  await expect(
    page.getByText("House - S01E01 - Pilot [Bluray-1080p].mkv"),
  ).toBeVisible();
});

test("a searching tile's arc holds still when motion is reduced, and spins otherwise", async ({
  page,
}) => {
  await reshape(page, /\/api\/wall(\?|$)/, (w) => {
    const items = w.items as {
      source: string;
      title: Record<string, unknown>;
    }[];
    const first = items.find((i) => i.source === "library")!;
    first.title = {
      ...first.title,
      badge: { state: "searching", label: "Searching" },
    };
    return w;
  });
  const arc = page.locator('.cell .state-dot[data-shape="arc"]').first();
  const spin = () => arc.evaluate((e) => getComputedStyle(e).animationName);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await go(page, "#/grid");
  await expect(arc).toBeVisible();
  expect(await spin()).not.toBe("none");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect.poll(spin).toBe("none");
});

// Reads the header on the first frames after the page closes; a fade-in starting then would read as no header at all.
const headerRightAfter = async (page: Page, close: () => Promise<unknown>) => {
  const was = await page.evaluate(() => location.hash);
  return Promise.all([
    page.evaluate(
      (was) =>
        new Promise<string>((done) => {
          const check = () => {
            if (location.hash === was) return requestAnimationFrame(check);
            requestAnimationFrame(() =>
              requestAnimationFrame(() => {
                const s = getComputedStyle(document.querySelector(".top")!);
                done(`${s.visibility} ${s.opacity}`);
              }),
            );
          };
          check();
        }),
      was,
    ),
    close(),
  ]).then(([seen]) => seen);
};

test("the library header is there on the first frames after Settings, Activity or a title closes", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await go(page, "#/grid");
  const header = page.getByRole("link", { name: "marquee, home" });
  await expect(header).toBeVisible();

  await page.getByRole("link", { name: "Settings" }).click();
  await expect(
    page.getByRole("heading", { name: "Settings", level: 1 }),
  ).toBeVisible();
  expect(
    await headerRightAfter(page, () => page.keyboard.press("Escape")),
  ).toBe("visible 1");

  await page.getByRole("link", { name: /^Activity/ }).click();
  await expect(
    page.getByRole("heading", { name: "Activity", level: 1 }),
  ).toBeVisible();
  expect(
    await headerRightAfter(page, () => page.keyboard.press("Escape")),
  ).toBe("visible 1");

  await page
    .getByRole("list", { name: "Library titles" })
    .getByRole("button")
    .first()
    .click();
  await expect(
    page.getByRole("main").getByRole("heading", { level: 1 }),
  ).toBeVisible();
  expect(await headerRightAfter(page, () => page.goBack())).toBe("visible 1");
});
