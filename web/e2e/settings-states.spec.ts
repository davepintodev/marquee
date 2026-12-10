import { expect, go, test, type Page } from "./fixtures";

const search = (page: Page) =>
  page.getByRole("textbox", { name: "Search settings" });
const row = (page: Page, label: string) =>
  page.locator(".sg-row", {
    has: page.locator(".sg-label", { hasText: label }),
  });

async function open(page: Page) {
  const patches: unknown[] = [];
  await page.route(/\/api\/settings$/, async (r) => {
    if (r.request().method() !== "PATCH") return r.fallback();
    patches.push(r.request().postDataJSON());
    const current = await (await page.request.get("/api/settings")).json();
    return r.fulfill({ json: current });
  });
  await go(page, "#/settings");
  await expect(
    page.getByRole("heading", { level: 1, name: "Settings" }),
  ).toBeVisible();
  return patches;
}

test("each description names what its setting does", async ({ page }) => {
  await open(page);
  for (const [label, text] of [
    ["TMDB API key", /titles, posters/],
    ["Dry run", /download nothing/],
    ["Movies path", /finished movies/],
  ] as const) {
    await search(page).fill(label);
    await expect(row(page, label)).toContainText(text);
  }
});

test("a second Esc with unsaved edits still asks before closing", async ({
  page,
}) => {
  await open(page);
  await search(page).fill("Check library folders");
  await page
    .getByRole("textbox", { name: "Check library folders every" })
    .fill("15m");
  await search(page).fill("check");
  await search(page).press("Escape");
  await expect(
    page.getByRole("group", { name: "Discard unsaved changes?" }),
  ).toHaveCount(0);
  await search(page).press("Escape");
  await expect(
    page.getByRole("group", { name: "Discard unsaved changes?" }),
  ).toBeVisible();
});
