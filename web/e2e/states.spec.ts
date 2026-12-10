import { queued } from "../src/fixtures";
import { reshape } from "./reshape";
import { expect, go, test, type Page } from "./fixtures";

type Check = { id: string; status: string };

test("Health's headline: dry-run alone is not downloading yet, a clean bill is ready", async ({
  page,
}) => {
  const checks =
    (want: Record<string, string>) => (h: Record<string, unknown>) => ({
      ...h,
      dryRun: "dry_run" in want,
      status: Object.values(want).includes("warning") ? "warning" : "ok",
      checks: (h.checks as Check[])
        .filter((c) => c.id in want)
        .map((c) => ({ ...c, status: want[c.id] })),
    });

  await reshape(
    page,
    /\/api\/health$/,
    checks({ dry_run: "warning", tmdb: "ok" }),
  );
  await go(page, "#/health");
  const main = page.getByRole("main", { name: "Health" });
  const head = main.getByRole("heading", {
    level: 2,
    name: /not downloading yet/i,
  });
  await expect(head).toBeVisible();
  await expect(head.locator("..")).toContainText("nothing downloads");
  await expect(main.getByText("1 warning · 1 passing")).toBeVisible();

  await page.unroute(/\/api\/health$/);
  await reshape(
    page,
    /\/api\/health$/,
    checks({ tmdb: "ok", aiostreams: "ok" }),
  );
  await go(page, "#/health");
  const ready = main.getByRole("heading", {
    level: 2,
    name: /ready to download/i,
  });
  await expect(ready).toBeVisible();
  await expect(ready.locator("..")).toContainText("Every check passed.");
  await expect(main.getByText("2 passing")).toBeVisible();
});

test("Rescan library says what it found in one toast and checks health again", async ({
  page,
}) => {
  await go(page, "#/health");
  const main = page.getByRole("main", { name: "Health" });
  await expect(main.getByRole("heading", { level: 2 }).first()).toBeVisible();
  let checks = 0;
  page.on("request", (r) => {
    if (/\/api\/health$/.test(r.url())) checks++;
  });
  await main.getByRole("button", { name: "Rescan library" }).click();
  await expect(page.locator(".toast")).toHaveText(/^Rescanned \d+ titles/);
  await expect(page.locator(".toast")).toHaveCount(1);
  await expect.poll(() => checks).toBe(1);
});

async function releases(page: Page) {
  await go(page, "#/title/movie-1233413");
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { level: 1 })).toBeVisible();
  await main.getByRole("button", { name: "More actions" }).click();
  await main.getByRole("button", { name: "Choose release" }).click();
  await expect(
    main.getByRole("table", { name: /^Releases for/ }),
  ).toBeVisible();
  return main;
}

test("a short release list has no fold", async ({ page }) => {
  await reshape(page, /\/releases(\?|$)/, (r) => ({
    ...r,
    candidates: (r.candidates as unknown[]).slice(0, 2),
    dropped: [],
  }));
  const main = await releases(page);
  await expect(main.locator(".rt-row")).toHaveCount(2);
  await expect(main.getByRole("button", { name: /more releases/ })).toHaveCount(
    0,
  );
});

test("a double click on a release grabs it once", async ({ page }) => {
  let grabs = 0;
  await page.route(/\/releases\/[^/]+\/grab$/, async (route) => {
    grabs++;
    await new Promise((r) => setTimeout(r, 300));
    await route.fulfill({
      status: 202,
      json: queued({ titleId: "movie-1233413" }),
    });
  });
  const main = await releases(page);
  const pick = main.getByRole("button", { name: /^Download / }).first();
  await pick.dblclick();
  await expect(main.getByText("Queued", { exact: true })).toBeVisible();
  expect(grabs).toBe(1);
});

test("a title whose files subfit does not list wears no subtitle badge", async ({
  page,
}) => {
  await reshape(page, /\/subtitles$/, () => ({ files: [] }));
  const asked = page.waitForResponse(/\/subtitles$/);
  await go(page, "#/title/movie-687163");
  await asked;
  const main = page.getByRole("main");
  await expect(
    main.getByRole("heading", { name: "Project Hail Mary", level: 1 }),
  ).toBeVisible();
  await expect(main.getByRole("button", { name: /^Subtitles/ })).toHaveCount(0);
});
