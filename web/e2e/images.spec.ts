import { afterPaint, expect, go, test, type Page } from "./fixtures";

function imageRequests(page: Page) {
  const urls: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/images/")) urls.push(r.url());
  });
  return urls;
}

async function settle(page: Page) {
  await page.waitForLoadState("networkidle");
}

test("a cold #/grid asks for no wall art and only sized posters", async ({
  page,
}) => {
  const urls = imageRequests(page);
  await go(page, "#/grid");
  await expect(page.locator(".cell-art img").first()).toBeVisible();
  await settle(page);

  await expect(page.locator(".ptile img")).toHaveCount(0);
  expect(urls.filter((u) => u.includes("/backdrop/"))).toEqual([]);
  expect(urls.length).toBeGreaterThan(0);
  for (const u of urls) expect(u).toMatch(/[?&]w=w(185|342)\b/);
});

test("the wall loads no library posters while it shows", async ({ page }) => {
  const urls = imageRequests(page);
  await go(page, "");
  await expect(page.locator(".ptile[data-shape] img").first()).toBeVisible();
  await settle(page);

  await expect(page.locator(".cell-art img")).toHaveCount(0);
  const tiles = await page
    .locator(".ptile img")
    .evaluateAll((els) => els.map((el) => el.getAttribute("loading")));
  for (const loading of tiles) expect(loading).toBe("eager");
  expect(urls.length).toBeLessThanOrEqual(tiles.length);
});

test("leaving the wall for the grid shows the posters", async ({ page }) => {
  await go(page, "");
  await expect(page.locator(".ptile[data-shape] img").first()).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.locator(".app")).toHaveAttribute("data-screen", "grid");
  await expect(page.locator(".cell-art img").first()).toBeVisible();
});

for (const hash of ["#/grid", "#/explore", "#/explore/discover"])
  test(`posters on ${hash} come in sized tiers, decoded off the main thread`, async ({
    page,
  }) => {
    await go(page, hash);
    const img = page.locator(".cell-art img").first();
    await expect(img).toBeVisible();
    await expect(img).toHaveAttribute("decoding", "async");
    await expect(img).toHaveAttribute("sizes", /px|vw/);
    const set = (await img.getAttribute("srcset")) ?? "";
    expect(set).toMatch(/[?&]w=w185 185w/);
    expect(set).toMatch(/[?&]w=w342 342w/);
  });

test("search results come in sized tiers", async ({ page }) => {
  await go(page, "#/grid");
  await page.getByRole("searchbox").fill("the");
  const img = page.locator(".found .cell-art img").first();
  await expect(img).toBeVisible();
  await expect(img).toHaveAttribute("srcset", /w=w185 185w/);
});

test("the title screen's hero art loads first", async ({ page }) => {
  await go(page, "#/title/movie-687163");
  for (const sel of [".ts-backdrop img", ".ts-poster img"]) {
    const img = page.locator(sel).first();
    await expect(img).toHaveAttribute("loading", "eager");
    await expect(img).toHaveAttribute("fetchpriority", "high");
    await expect(img).toHaveAttribute("decoding", "async");
  }
  await expect(page.locator(".ts-backdrop img").first()).toHaveAttribute(
    "srcset",
    /w=w780 780w.*w=w1280 1280w/,
  );
});

test("a person's hero art loads first", async ({ page }) => {
  await go(page, "#/person/1001");
  const img = page.locator(".ts-backdrop img").first();
  await expect(img).toHaveAttribute("loading", "eager");
  await expect(img).toHaveAttribute("fetchpriority", "high");
  await expect(img).toHaveAttribute("srcset", /w=w1280 1280w/);
});

test("switching library filters keeps the posters that stay", async ({
  page,
}) => {
  await go(page, "#/grid");
  const state = page.getByRole("combobox", { name: /^State:/ });
  await state.click();
  await page.getByRole("option", { name: /^Downloaded/ }).click();
  await expect(state).toHaveAccessibleName(/^State: Downloaded/);
  const cell = page.locator(".tiles .cell[data-tid^='movie-']").first();
  await expect(cell.locator("img")).toBeVisible();
  const id = await cell.getAttribute("data-tid");
  await cell
    .locator("img")
    .evaluate((el) => ((el as HTMLElement).dataset.kept = "1"));
  const kept = page.locator(`.tiles .cell[data-tid='${id}'] img`);

  const chip = page.getByRole("button", { name: /^Movies, / });
  await chip.click();
  await expect(chip).toHaveAttribute("aria-pressed", "true");
  await expect(kept).toHaveAttribute("data-kept", "1");
  await chip.click();
  await expect(chip).toHaveAttribute("aria-pressed", "false");
  await expect(kept).toHaveAttribute("data-kept", "1");

  await state.click();
  await page.getByRole("option", { name: /^All/ }).click();
  await expect(state).toHaveAccessibleName(/^State: All/);
  await expect(kept).toHaveAttribute("data-kept", "1");
});

test("the stage behind an opaque title screen is not blurred", async ({
  page,
}) => {
  await go(page, "#/title/movie-687163");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect
    .poll(() =>
      page
        .locator(".library-stage")
        .evaluate((el) => getComputedStyle(el).filter),
    )
    .toBe("none");
});

test("the search results behind an opaque title screen are not blurred", async ({
  page,
}) => {
  await go(page, "#/grid");
  await page.getByRole("searchbox").fill("the");
  const first = page.locator(".found .cell").first();
  await expect(first).toBeVisible();
  await first.click();
  await expect(page.locator(".ts h1")).toBeVisible();
  await expect
    .poll(() =>
      page
        .locator(".search-panel")
        .evaluate((el) => getComputedStyle(el).filter),
    )
    .toBe("none");
});

test("hovering the wall tints the invite from the tiles on screen, fetching nothing more", async ({
  page,
  errors,
}) => {
  const wall = await page.request.get("/api/wall");
  const id = (await wall.json()).items[0].title.id as string;
  const broken = new RegExp(`/api/images/(poster|backdrop)/${id}(\\?|$)`);
  errors.allow(404, broken);
  await page.route(broken, (r) => r.fulfill({ status: 404, body: "" }));
  const urls = imageRequests(page);
  await go(page, "");
  await expect(page.locator(".ptile[data-shape] img").first()).toBeVisible();
  await settle(page);
  await expect(page.locator(".ptile .art-fallback").first()).toBeVisible();
  for (const tile of await page.locator(".ptile").all()) {
    await tile.hover({ force: true });
    await afterPaint(page);
  }
  await settle(page);

  const asked = urls.map((u) => new URL(u).pathname + new URL(u).search);
  const fetchedTwice = asked.filter((u, i) => asked.indexOf(u) !== i);
  expect(fetchedTwice).toEqual([]);
  for (const u of urls) expect(u).toMatch(/[?&]w=w\d+\b/);
});

for (const width of [390, 500, 640])
  test(`library posters at ${width}px load a source close to their tile width`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await go(page, "#/grid");
    await expect(page.locator(".cell-art img").first()).toBeVisible();
    await settle(page);
    const picked = await page.locator(".cell-art img").evaluateAll((els) =>
      els.map((el) => {
        const img = el as HTMLImageElement;
        return {
          src: Number(/[?&]w=w(\d+)/.exec(img.currentSrc)?.[1]),
          drawn: img.getBoundingClientRect().width,
        };
      }),
    );
    expect(picked.length).toBeGreaterThan(0);
    for (const { src, drawn } of picked)
      expect(src, `w${src} for a ${drawn}px tile`).toBeLessThanOrEqual(
        drawn * 1.5,
      );
  });
