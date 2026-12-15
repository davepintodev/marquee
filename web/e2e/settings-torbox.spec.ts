import { servers } from "./servers";
import { expect, go, test, type Page } from "./fixtures";

test.use({ baseURL: `http://${servers.torbox}` });

// The fake is shared by every spec, so a save is answered here and the
// fake's settings stay as they were.
async function open(page: Page, section: string) {
  const patches: unknown[] = [];
  await page.route(/\/api\/settings$/, async (r) => {
    if (r.request().method() !== "PATCH") return r.fallback();
    patches.push(r.request().postDataJSON());
    const current = await (await page.request.get("/api/settings")).json();
    return r.fulfill({ json: { ...current, checks: [] } });
  });
  await go(page, "#/settings");
  await page
    .getByRole("navigation", { name: "Settings sections" })
    .getByRole("button", { name: section })
    .click();
  return patches;
}

test("a number and a switch are sent as a number and a boolean, a profile as its name", async ({
  page,
}) => {
  const patches = await open(page, "Downloads");
  await page
    .getByRole("textbox", { name: "Uncached releases at once" })
    .fill("4");
  await page.getByRole("checkbox", { name: "Dry run" }).click();
  await page.getByRole("button", { name: "Save Downloads" }).click();
  await expect(page.locator(".toast")).toHaveText(/Saved Downloads/);
  expect(patches).toEqual([{ torbox_max_active: 4, dry_run: false }]);

  await page
    .getByRole("navigation", { name: "Settings sections" })
    .getByRole("button", { name: "Profiles" })
    .click();
  await page
    .getByRole("combobox", { name: "Default movie profile" })
    .selectOption("everything");
  await page.getByRole("button", { name: "Save Profiles" }).click();
  await expect(page.locator(".toast")).toHaveText(/Saved Profiles/);
  expect(patches[1]).toEqual({ default_movie_profile: "everything" });
});

test("a search result saves its whole group, even edits made before the search narrowed the rows", async ({
  page,
}) => {
  const patches = await open(page, "Downloads");
  await page
    .getByRole("textbox", { name: "Uncached releases at once" })
    .fill("5");
  await page.getByRole("textbox", { name: "Search settings" }).fill("check");
  await page
    .getByRole("textbox", { name: "Check library folders every" })
    .fill("15m");
  await page.getByRole("button", { name: "Save Downloads" }).click();
  await expect(page.locator(".toast")).toHaveText(/Saved Downloads/);
  expect(patches).toEqual([{ torbox_max_active: 5, rescan_interval: "15m" }]);
});
