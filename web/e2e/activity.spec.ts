import { expect, test, type Page } from "./fixtures";

async function activity(page: Page) {
  await page.goto("about:blank");
  await page.goto("/#/grid");
  await page.getByRole("link", { name: "Activity" }).click();
  await expect(
    page.getByRole("heading", { name: "Activity", level: 1 }),
  ).toBeVisible();
}

test("Close and Esc both return from Activity to the grid", async ({
  page,
}) => {
  await activity(page);
  await page.getByRole("button", { name: "Close" }).click();
  await expect(page).toHaveURL(/#\/grid$/);
  await page.getByRole("link", { name: "Activity" }).click();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/#\/grid$/);
  await expect(
    page.getByRole("heading", { name: "Activity", level: 1 }),
  ).toHaveCount(0);
});

test("a library title on Activity opens its own page", async ({ page }) => {
  await activity(page);
  await page
    .locator(".board-main")
    .getByRole("link", { name: "Friends", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Friends", level: 1 }),
  ).toBeVisible();
});

test("Pause all on a title's group pauses its episodes and Resume brings them back", async ({
  page,
}) => {
  await activity(page);
  const friends = page
    .locator(".board-main section, .board-main li")
    .filter({
      has: page.getByRole("heading", { level: 3, name: "Friends" }),
    })
    .first();
  await friends
    .getByRole("button", { name: "Pause all downloads of Friends" })
    .click();
  await expect(
    friends.getByRole("button", { name: "Resume downloads of Friends" }),
  ).toBeVisible();
  await expect(friends.getByText(/paused/i).first()).toBeVisible();
  await friends
    .getByRole("button", { name: "Resume downloads of Friends" })
    .click();
  await expect(
    friends.getByRole("button", { name: "Pause all downloads of Friends" }),
  ).toBeVisible();
});
