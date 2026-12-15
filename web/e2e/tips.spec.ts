import { expect, go, test, type Page } from "./fixtures";

const pill = (page: Page) => page.locator(".tip:not([hidden])");

test("a tip that is a control's name sets it once, stays out of the accessibility tree, and shows on keyboard focus until Esc or blur", async ({
  page,
}) => {
  await go(page, "#/grid");
  const search = page.getByRole("searchbox");
  await search.fill("dune");
  const clear = page.getByRole("button", { name: "Clear search" });
  await expect(clear).toHaveAccessibleDescription("");
  await expect(clear).not.toHaveAttribute("title", /.*/);

  await search.focus();
  await page.keyboard.press("Tab");
  await expect(clear).toBeFocused();
  await expect(pill(page)).toHaveText("Clear search");
  await expect(pill(page)).toHaveAttribute("aria-hidden", "true");
  await expect(page.getByRole("tooltip")).toHaveCount(0);

  await page.keyboard.press("Escape");
  await expect(pill(page)).toHaveCount(0);
  await expect(clear).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(pill(page)).toHaveText("Clear search");
  await page.keyboard.press("Shift+Tab");
  await expect(pill(page)).toHaveCount(0);
});

test("a control with a longer name keeps it; a mouse press puts its tip away, the click still acts, and mouse focus shows none", async ({
  page,
}) => {
  await page.clock.install();
  await go(page, "#/title/movie-438631");
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { level: 1 })).toBeVisible();
  const more = main.getByRole("button", { name: "More actions" });
  await expect(more).toHaveAccessibleName("More actions");

  await more.hover();
  await expect(pill(page)).toHaveText("More");
  await more.click();
  await expect(more).toHaveAttribute("aria-expanded", "true");
  await expect(more).toBeFocused();
  await page.clock.runFor(600);
  await expect(pill(page)).toHaveCount(0);
});

test("a hover tip takes the first Esc even with focus elsewhere; the next Esc leaves the page", async ({
  page,
}) => {
  await go(page, "#/title/movie-438631");
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { level: 1 })).toBeVisible();
  const at = page.url();
  await main.getByRole("button", { name: "More actions" }).hover();
  await expect(pill(page)).toHaveText("More");
  await page.keyboard.press("Escape");
  await expect(pill(page)).toHaveCount(0);
  expect(page.url()).toBe(at);
  await page.keyboard.press("Escape");
  await expect.poll(() => page.url()).not.toBe(at);
});

test("the next title's step button, mounted under the resting pointer, pops no tip to take the Esc", async ({
  page,
}) => {
  await page.clock.install();
  await go(page, "#/grid");
  await page.getByRole("button", { name: /^Movies, / }).click();
  await page
    .getByRole("list", { name: "Library titles" })
    .getByRole("button")
    .nth(2)
    .click();
  const main = page.getByRole("main");
  const heading = main.getByRole("heading", { level: 1 });
  const before = await heading.textContent();
  await main.getByRole("button", { name: /^Previous title/ }).click();
  await expect(heading).not.toHaveText(before!);
  await page.clock.runFor(600);
  await expect(pill(page)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.locator(".ts")).toHaveCount(0);
});

test("focus a dialog places after Enter pops no tip that would take its Esc", async ({
  page,
}) => {
  await page.clock.install();
  await go(page, "#/person/1001");
  const more = page.getByRole("button", { name: "Read more" });
  await more.focus();
  await page.keyboard.press("Enter");
  const bio = page.getByRole("dialog", { name: "About Ryan Gosling" });
  await expect(
    bio.getByRole("button", { name: "Close biography" }),
  ).toBeFocused();
  await page.clock.runFor(500);
  await expect(pill(page)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(bio).toHaveCount(0);
});

test("a tip that adds detail describes the link with the detail alone; without detail there is no description", async ({
  page,
}) => {
  await go(page, "#/grid");
  const pages = page.getByRole("navigation", { name: "Pages" });
  const activity = pages.getByRole("link", { name: "Activity" });
  await expect(activity).toHaveAccessibleName("Activity");
  await expect(activity).toHaveAccessibleDescription(/^\d+ downloading$/);
  await expect(
    pages.getByRole("link", { name: "Settings" }),
  ).toHaveAccessibleDescription("");
});

test("a link with no tip text is left untouched and shows no tip", async ({
  page,
}) => {
  await go(page, "#/activity");
  const links = page.locator(".page-activity h3 a:not([aria-describedby])");
  await expect(links.first()).toBeVisible();
  const link = links.first();
  await expect(link).not.toHaveAttribute("aria-label", /.*/);
  await expect(link).toHaveAccessibleName((await link.textContent())!);
  await link.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(link).toBeFocused();
  await expect(pill(page)).toHaveCount(0);
});
