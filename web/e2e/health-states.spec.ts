import { reshape } from "./reshape";
import { expect, go, test, type Page } from "./fixtures";

const HEALTH = /\/api\/health$/;
const check = (id: string, name: string, status = "ok", message = "Fine.") => ({
  id,
  name,
  status,
  message,
});
const clean = {
  status: "ok",
  dryRun: false,
  libraryProblems: [],
};

async function health(page: Page, over: Record<string, unknown>) {
  await page.unroute(HEALTH);
  await reshape(page, HEALTH, (h) => ({ ...h, ...clean, ...over }));
  await go(page, "#/health");
  const main = page.getByRole("main", { name: "Health" });
  await expect(main.getByRole("heading", { level: 2 }).first()).toBeVisible();
  return main;
}
const stops = (page: Page) =>
  page
    .getByRole("list", { name: /in the order a title travels/i })
    .getByRole("listitem");
const names = (page: Page) =>
  stops(page).evaluateAll((li) =>
    li.map((s) => s.querySelector(".bd-name")?.firstChild?.textContent),
  );
const attrs = (page: Page, attr: string) =>
  stops(page).evaluateAll((li, a) => li.map((s) => s.getAttribute(a)), attr);

test("a Jellyfin-only problem, a subfit that is down or a plain warning never blocks the headline", async ({
  page,
}) => {
  let main = await health(page, {
    status: "error",
    checks: [
      check("jellyfin", "Jellyfin", "error", "Jellyfin is not answering."),
    ],
  });
  let head = main.getByRole("heading", {
    level: 2,
    name: /ready to download/i,
  });
  await expect(head.locator("..")).toHaveAttribute("data-blocked", "false");

  main = await health(page, {
    status: "error",
    checks: [check("subfit", "subfit", "error")],
  });
  head = main.getByRole("heading", { level: 2, name: /ready to download/i });
  await expect(head.locator("..")).toHaveAttribute("data-blocked", "false");

  main = await health(page, {
    status: "warning",
    checks: [check("fake_data", "Data", "warning", "Some fixture data.")],
  });
  await expect(
    main.getByRole("heading", { level: 2, name: /ready, with a note/i }),
  ).toBeVisible();
});

test("the path runs TMDB, AIOStreams, TorBox, Jellyfin, subfit, with a check this build does not know last", async ({
  page,
}) => {
  await health(page, {
    status: "warning",
    checks: [
      check("later", "Later"),
      check("subfit", "subfit", "warning"),
      check("jellyfin", "Jellyfin"),
      check("torbox", "TorBox"),
      check("tmdb", "TMDB"),
      check("aiostreams", "AIOStreams"),
    ],
  });
  expect(await names(page)).toEqual([
    "TMDB",
    "AIOStreams",
    "TorBox",
    "Jellyfin",
    "subfit",
    "Later",
  ]);
  expect((await attrs(page, "data-status"))[4]).toBe("warning");
});

test("dry-run is a gate across the path: a failed check breaks the link into it, and past the gate the links are paused", async ({
  page,
}) => {
  await health(page, {
    status: "error",
    dryRun: true,
    checks: [
      check("dry_run", "Dry-run", "warning"),
      check("aiostreams", "AIOStreams", "error"),
      check("tmdb", "TMDB"),
      check("temp_path", "Temp path", "error"),
    ],
  });
  expect(await attrs(page, "data-gate")).toEqual([
    "false",
    "false",
    "true",
    "false",
  ]);
  expect(await attrs(page, "data-out")).toEqual([
    "broken",
    "flow",
    "broken",
    "end",
  ]);

  await health(page, {
    status: "warning",
    dryRun: true,
    checks: [
      check("dry_run", "Dry-run", "warning"),
      check("tmdb", "TMDB"),
      check("temp_path", "Temp path"),
    ],
  });
  expect(await attrs(page, "data-out")).toEqual(["flow", "paused", "end"]);
});

test("the library reads its counts and problems in words, singular or plural, and an empty one has nothing to unfold", async ({
  page,
}) => {
  const fake = await (await page.request.get("/api/health")).json();
  let main = await health(page, {
    libraryTotals: {
      movies: { monitored: 1, onDisk: 1, total: 1 },
      episodes: { monitored: 1, onDisk: 1, total: 1 },
    },
    libraryProblems: [fake.libraryProblems[0]],
  });
  let lib = main.getByRole("region", { name: /library/i });
  await expect(
    lib.getByText("1 of 1 movie · 1 of 1 episode on disk"),
  ).toBeVisible();
  await expect(lib.getByText("1 problem", { exact: true })).toBeVisible();

  main = await health(page, {
    libraryTotals: {
      movies: { monitored: 4, onDisk: 4, total: 4 },
      episodes: { monitored: 10, onDisk: 8, total: 13 },
    },
  });
  lib = main.getByRole("region", { name: /library/i });
  await expect(
    lib.getByText("4 of 4 movies · 8 of 13 episodes on disk"),
  ).toBeVisible();

  main = await health(page, {
    libraryTotals: {
      movies: { monitored: 0, onDisk: 0, total: 0 },
      episodes: { monitored: 0, onDisk: 0, total: 0 },
    },
  });
  lib = main.getByRole("region", { name: /library/i });
  await expect(lib.getByText("No problems")).toBeVisible();
  await expect(
    lib.getByText("0 of 0 movies · 0 of 0 episodes on disk"),
  ).toBeVisible();
  await expect(lib.getByRole("button")).toHaveText(["Rescan library"]);
});

for (const [width, target] of [
  [1280, "bd-detail"],
  [390, "bd-line"],
] as const)
  test(`Show details points at what it unfolds at ${width}px, never at a hidden list`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    await go(page, "#/health");
    const show = page.getByRole("button", { name: /show details/i });
    await expect(show).not.toHaveAttribute("aria-controls");
    await expect(show.locator(".fold-chev")).toBeAttached();
    await show.click();
    const hide = page.getByRole("button", { name: /hide details/i });
    const id = await hide.getAttribute("aria-controls");
    await expect(page.locator(`[id="${id}"]`)).toHaveClass(new RegExp(target));
  });
