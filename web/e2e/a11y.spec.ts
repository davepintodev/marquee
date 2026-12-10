import { expect, test, type Page } from "./fixtures";

async function go(page: Page, hash: string) {
  await page.goto("about:blank");
  await page.goto(`/${hash}`);
}

for (const [hash, title] of [
  ["#/", "marquee"],
  ["#/grid", "Library · marquee"],
  ["#/explore", "Explore · marquee"],
  ["#/explore/discover", "Discover · marquee"],
  ["#/activity", "Activity · marquee"],
  ["#/health", "Health · marquee"],
  ["#/settings", "Settings · marquee"],
  ["#/settings/new-profile", "New profile · marquee"],
  ["#/settings/profile/default", "default · marquee"],
  ["#/title/series-1408", "House · marquee"],
]) {
  test(`the tab title at ${hash} is ${title}`, async ({ page }) => {
    await go(page, hash);
    await expect(page).toHaveTitle(title);
  });
}

for (const [hash, heading] of [
  ["#/grid", "Library"],
  ["#/explore", "Explore"],
]) {
  test(`${hash} has one main with its h1, and a skip link first that moves focus to it`, async ({
    page,
  }) => {
    await go(page, hash);
    const main = page.getByRole("main");
    await expect(
      main.getByRole("heading", { level: 1, name: heading }),
    ).toBeAttached();
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    const skip = page.getByRole("link", { name: "Skip to content" });
    const first = await page.evaluate(
      () =>
        document.querySelector<HTMLElement>(
          "a[href], button, input, select, textarea, [tabindex]:not([tabindex='-1'])",
        )?.textContent,
    );
    expect(first).toBe("Skip to content");
    await skip.focus();
    await page.keyboard.press("Enter");
    await expect(main).toBeFocused();
    await expect(page).toHaveURL(new RegExp(`${hash}$`));
  });
}

test("a page over the grid is the only main, with no skip link in front of it", async ({
  page,
}) => {
  await go(page, "#/health");
  await expect(
    page.getByRole("heading", { level: 1, name: "Health" }),
  ).toBeVisible();
  await expect(page.getByRole("main")).toHaveCount(1);
  await expect(page.getByRole("link", { name: "Skip to content" })).toHaveCount(
    0,
  );
});

test("a title and a person open with focus on the page, Settings on its heading", async ({
  page,
}) => {
  await go(page, "#/title/movie-693134");
  await expect(page.getByRole("main")).toBeFocused();
  await page
    .getByRole("list", { name: "Cast" })
    .getByRole("button")
    .first()
    .click();
  await expect(
    page.getByRole("main", { name: "Timothée Chalamet" }),
  ).toBeFocused();

  await go(page, "#/settings");
  await expect(
    page.getByRole("heading", { level: 1, name: "Settings" }),
  ).toBeFocused();
});

test("the Trailer button announces a dialog and no expanded state", async ({
  page,
}) => {
  await go(page, "#/title/movie-687163");
  const trailer = page.getByRole("button", { name: "Trailer" });
  await expect(trailer).toHaveAttribute("aria-haspopup", "dialog");
  await expect(trailer).not.toHaveAttribute("aria-expanded", /.*/);
});

test("the release list is a table whose sorted column carries aria-sort", async ({
  page,
}) => {
  await go(page, "#/title/movie-1064213");
  const main = page.getByRole("main");
  await main.getByRole("button", { name: "More actions" }).click();
  await main.getByRole("button", { name: "Choose release" }).click();
  const table = main.getByRole("table", { name: /^Releases for/ });
  await table.getByRole("button", { name: /^Size/ }).click();
  await expect(
    table.getByRole("columnheader").filter({ hasText: "Size" }),
  ).toHaveAttribute("aria-sort", /ascending|descending/);
});
