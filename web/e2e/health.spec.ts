import { expect, test } from "./fixtures";

test("the header's Activity, Health and Settings are icon links, the open page's marked current", async ({
  page,
}) => {
  await page.goto("/#/grid");
  const nav = page.getByRole("navigation", { name: "Pages" });
  await expect(nav.getByRole("link")).toHaveText([/^\d*$/, "", ""]);
  for (const name of ["Activity", "Health", "Settings"]) {
    await nav.getByRole("link", { name }).click();
    await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();
    await expect(nav.getByRole("link", { name })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(nav.locator("[aria-current]")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("heading", { name, level: 1 })).toHaveCount(0);
  }
  await expect(page.getByRole("link", { name: "marquee, home" })).toBeVisible();
  await expect(page.getByRole("searchbox")).toHaveAttribute(
    "placeholder",
    "Title or year",
  );
});

test("the Activity icon counts the downloads that are moving", async ({
  page,
}) => {
  await page.goto("/#/grid");
  const activity = page
    .getByRole("navigation", { name: "Pages" })
    .getByRole("link", { name: /^Activity/ });
  await expect(activity.locator("b, .badge")).toHaveText(/^\d+$/);
});

test("Health answers the one question first, then the path of checks in a title's order", async ({
  page,
}) => {
  await page.goto("/#/health");
  const main = page.getByRole("main", { name: "Health" });
  await expect(
    main.getByRole("heading", { name: "Not downloading yet", level: 2 }),
  ).toBeVisible();
  await expect(
    main.getByText("1 problem · 2 warnings · 5 passing"),
  ).toBeVisible();
  await expect(
    main
      .getByRole("list", { name: "Checks, in the order a title travels" })
      .getByRole("listitem"),
  ).toHaveText([
    /^Data\s*Warning$/,
    /^TMDB$/,
    /^AIOStreams$/,
    /^Dry run\s*Warning$/,
    /^Download folder$/,
    /^Library folders$/,
    /^Jellyfin\s*Problem$/,
    /^subfit$/,
  ]);
  const buttons = main.getByRole("button");
  await expect(buttons).toHaveCount(10);
  for (const [i, name] of [
    "Close",
    "Check again",
    "TMDB, OK",
    "AIOStreams, OK",
    "Download folder, OK",
    "Library folders, OK",
    "subfit, OK",
    "Show details",
    "Show problems",
    "Rescan library",
  ].entries())
    await expect(buttons.nth(i)).toHaveAccessibleName(name);
});

test("Show details unfolds every check's message and Hide details folds it back", async ({
  page,
}) => {
  await page.goto("/#/health");
  const main = page.getByRole("main", { name: "Health" });
  const details = main.getByRole("list", { name: "Check details" });
  await expect(details).toHaveCount(0);
  await main.getByRole("button", { name: "Show details" }).focus();
  await page.keyboard.press("Enter");
  await expect(details.getByRole("listitem")).toHaveCount(8);
  await expect(details).toContainText("Cannot reach Jellyfin.");
  await main.getByRole("button", { name: "Hide details" }).click();
  await expect(details).toHaveCount(0);
});

test("the library is folded to its totals and Show problems lists each with its reason", async ({
  page,
}) => {
  await page.goto("/#/health");
  const library = page
    .getByRole("main", { name: "Health" })
    .getByRole("region", { name: "Library" });
  await expect(library).toContainText(
    "6 of 7 movies · 12 of 15 episodes on disk",
  );
  await expect(library).toContainText("4 problems");
  await library.getByRole("button", { name: "Show problems" }).click();
  await expect(library.getByRole("listitem")).toHaveCount(4);
});

test("Check again asks once more and Close closes the page", async ({
  page,
}) => {
  await page.goto("/#/health");
  const main = page.getByRole("main", { name: "Health" });
  await expect(main.getByText(/passing/)).toBeVisible();
  const probe = page.waitForRequest(
    (r) => r.url().includes("/api/health") && r.method() === "GET",
  );
  await main.getByRole("button", { name: "Check again" }).click();
  await probe;
  await expect(main.getByText(/passing/)).toBeVisible();
  await main.getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("main", { name: "Health" })).toHaveCount(0);
});

test("without a token the API token section says none is set", async ({
  page,
}) => {
  await page.goto("/#/health");
  await expect(page.getByRole("heading", { name: "Health" })).toBeVisible();
  await expect(page.getByRole("region", { name: "API token" })).toHaveCount(0);
  await page.goto("/#/settings");
  await page.getByRole("button", { name: "Server", exact: true }).click();
  await expect(page.getByRole("region", { name: "API token" })).toContainText(
    "No API token is set.",
  );
});

test("/health still works as a path: it opens Health over the app", async ({
  page,
}) => {
  await page.goto("/health");
  await expect(
    page.getByRole("heading", { name: "Health", level: 1 }),
  ).toBeVisible();
  await expect(page).toHaveURL(/#\/health$/);
});
