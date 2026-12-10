import { servers } from "./servers";
import { expect, test } from "./fixtures";

test.use({ baseURL: `http://${servers.real}` });

// The service behind this page is the real one, serving the same UI; only
// TMDB, AIOStreams, the debrid file server, TorBox, Jellyfin and subfit are fakes.
test("a title added from its page downloads, imports and reads Downloaded in the grid without a reload", async ({
  page,
}) => {
  await page.goto("/#/grid");
  await page.getByRole("searchbox").fill("dune");
  await page
    .getByRole("list", { name: "Results" })
    .getByRole("button", { name: /Dune/ })
    .click();
  const title = page.getByRole("main");
  await title.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.locator(".toast")).toContainText("Dune");
  await expect(
    title.getByRole("button", { name: "Monitored", exact: true }),
  ).toBeVisible();

  await title.getByRole("button", { name: "Back" }).click();
  await expect(page.locator(".ts")).toHaveCount(0);
  await page.keyboard.press("Escape");

  const dune = page.getByRole("button", { name: /^Dune \(2021\)/ }).first();
  await expect(dune).toHaveAccessibleName(/Downloading · \d+%/, {
    timeout: 30_000,
  });
  await expect(dune).toHaveAccessibleName("Dune (2021), Downloaded", {
    timeout: 60_000,
  });

  await page.getByRole("link", { name: "Activity" }).click();
  await expect(
    page.getByRole("region", { name: "History" }).getByText(/Added Dune/),
  ).toBeVisible();
});

test("a release picked by hand on the title page is queued and shows in Activity", async ({
  page,
}) => {
  await page.goto("/#/grid");
  await page.getByRole("searchbox").fill("arrival");
  await page
    .getByRole("list", { name: "Results" })
    .getByRole("button", { name: /Arrival/ })
    .click();
  const title = page.getByRole("main");
  await title.getByRole("button", { name: "More actions" }).click();
  await title.getByRole("button", { name: "Choose release" }).click();
  await title
    .getByRole("button", { name: "Download Arrival.2016.1080p.WEB-DL.mkv" })
    .click();
  await expect(page.locator(".toast")).toContainText(
    "Downloading soon: Arrival.2016.1080p.WEB-DL.mkv",
  );

  // The first Esc folds the releases, the second leaves the page.
  await page.keyboard.press("Escape");
  await expect(page.getByRole("table", { name: /^Releases for/ })).toHaveCount(
    0,
  );
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "Activity" }).click();
  await expect(
    page
      .locator(".board-main")
      .getByRole("link", { name: "Arrival", exact: true }),
  ).toBeVisible();
});

test("a title with no cached release is fetched by TorBox: Caching on the wall, then Downloaded", async ({
  page,
}) => {
  await page.goto("/#/grid");
  await page.getByRole("searchbox").fill("heat");
  await page
    .getByRole("list", { name: "Results" })
    .getByRole("button", { name: /Heat/ })
    .click();
  const title = page.getByRole("main");
  await title.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.locator(".toast")).toContainText("Heat");

  await title.getByRole("button", { name: "Back" }).click();
  await page.keyboard.press("Escape");

  const heat = page.getByRole("button", { name: /^Heat \(1995\)/ }).first();
  await expect(heat).toHaveAccessibleName(/Fetching on TorBox · \d+%/, {
    timeout: 30_000,
  });
  await expect(heat).toHaveAccessibleName("Heat (1995), Downloaded", {
    timeout: 90_000,
  });
});

test("a downloaded title can change its quality profile, rescan, and be removed with its files", async ({
  page,
}) => {
  await page.goto("/#/grid");
  await page
    .getByRole("button", { name: /^Dune \(2021\)/ })
    .first()
    .click();
  const title = page.getByRole("main");

  await expect(
    title.getByRole("button", { name: "Subtitles synced" }),
  ).toBeVisible();
  const health = await (await page.request.get("/api/health")).json();
  expect(
    health.checks.find((c: { id: string }) => c.id === "subfit"),
  ).toMatchObject({ status: "ok" });

  await title.getByRole("button", { name: "More actions" }).click();
  const profile = title.getByRole("combobox", { name: "Quality profile" });
  await expect(profile).toHaveValue("tv-safe");
  await profile.selectOption("any-1080p");
  await expect(page.locator(".toast")).toContainText(
    "now uses the any-1080p profile",
  );

  await title
    .getByRole("button", { name: "Recheck file", exact: true })
    .click();
  await expect(page.locator(".toast")).toContainText("Rescanned “Dune”");

  await title.getByRole("button", { name: "More actions" }).click();
  await title.getByRole("button", { name: "Remove…" }).click();
  const remove = page.getByRole("alertdialog");
  await remove.getByLabel("Also delete files from disk").check();
  await remove
    .getByRole("button", { name: /^Remove “Dune” and delete its files/ })
    .click();
  await expect(page.locator(".toast")).toContainText("deleted its files");
});
