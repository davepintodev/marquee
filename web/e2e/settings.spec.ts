import { expect, go, test, type Page } from "./fixtures";

const ask = (page: Page) =>
  page.getByRole("group", { name: "Discard unsaved changes?" });
const settingsOpen = (page: Page) =>
  page.getByRole("heading", { level: 1, name: "Settings" });

async function editDownloads(page: Page) {
  await go(page, "#/grid");
  await page.getByRole("link", { name: "Settings" }).click();
  await page
    .getByRole("navigation", { name: "Settings sections" })
    .getByRole("button", { name: "Downloads" })
    .click();
  await expect(
    page.getByRole("button", { name: "Save Downloads" }),
  ).toHaveCount(0);
  const field = page.getByRole("textbox", {
    name: "Check library folders every",
  });
  const saved = await field.inputValue();
  await field.fill("17m");
  await expect(
    page.getByRole("button", { name: "Save Downloads" }),
  ).toBeVisible();
  return { field, saved };
}

test("browser Back with unsaved edits asks first and stays; Keep editing returns focus to the field, Discard leaves", async ({
  page,
}) => {
  const { field } = await editDownloads(page);
  await page.goBack();
  await expect(ask(page)).toBeVisible();
  await expect(settingsOpen(page)).toBeVisible();
  await expect(page).toHaveURL(/#\/settings$/);
  await page.getByRole("button", { name: "Keep editing" }).click();
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("17m");

  await page.goBack();
  await expect(ask(page)).toBeVisible();
  await page.getByRole("button", { name: "Discard" }).click();
  await expect(settingsOpen(page)).toHaveCount(0);
  await expect(page).toHaveURL(/#\/grid$/);
});

test("a typed address with unsaved edits asks first; Discard goes where it pointed", async ({
  page,
}) => {
  await editDownloads(page);
  await page.evaluate(() => (window.location.hash = "#/activity"));
  await expect(ask(page)).toBeVisible();
  await expect(settingsOpen(page)).toBeVisible();
  await page.getByRole("button", { name: "Discard" }).click();
  await expect(
    page.getByRole("heading", { name: "Activity", level: 1 }),
  ).toBeVisible();
});

test("Close with unsaved edits asks; an edit put back to its saved value closes without asking", async ({
  page,
}) => {
  const { field, saved } = await editDownloads(page);
  await page.getByRole("button", { name: "Close" }).click();
  await expect(ask(page)).toBeVisible();
  await page.getByRole("button", { name: "Keep editing" }).click();
  await expect(page.getByRole("button", { name: "Close" })).toBeFocused();

  await field.fill(saved);
  await expect(
    page.getByRole("button", { name: "Save Downloads" }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Close" }).click();
  await expect(ask(page)).toHaveCount(0);
  await expect(settingsOpen(page)).toHaveCount(0);
});

test("a reload with unsaved edits is held by the browser's own question", async ({
  page,
}) => {
  await editDownloads(page);
  const asked = new Promise<string>((resolve) =>
    page.once("dialog", (d) => {
      resolve(d.type());
      void d.dismiss();
    }),
  );
  // Chromium only asks before unload after the page saw a real gesture.
  await page.getByRole("heading", { level: 1, name: "Settings" }).click();
  void page.reload().catch(() => {});
  expect(await asked).toBe("beforeunload");
  await expect(
    page.getByRole("textbox", { name: "Check library folders every" }),
  ).toHaveValue("17m");
});

test("/ focuses the settings search, Esc clears it, a second Esc closes the page", async ({
  page,
}) => {
  await go(page, "#/settings");
  await expect(settingsOpen(page)).toBeVisible();
  await page.keyboard.press("/");
  const search = page.getByRole("textbox", { name: "Search settings" });
  await expect(search).toBeFocused();
  await page.keyboard.type("jellyfin");
  await expect(page.getByText("Jellyfin URL")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(search).toHaveValue("");
  await page.keyboard.press("Escape");
  await expect(settingsOpen(page)).toHaveCount(0);
});

test("a secret shows only whether it is set, offers Replace or Add, and an empty one offers Add", async ({
  page,
}) => {
  await go(page, "#/settings");
  const sources = page.getByRole("region", { name: "Sources" });
  await expect(sources).toContainText("••••••");
  await expect(
    sources.getByRole("button", { name: "Replace AIOStreams manifest URL" }),
  ).toBeVisible();
  await expect(
    sources.getByRole("button", { name: /^Clear AIOStreams/ }),
  ).toHaveCount(0);
  await sources.getByRole("button", { name: "Add OMDb key" }).click();
  await expect(sources.getByLabel(/OMDb key/)).toBeFocused();
  await page.getByRole("button", { name: "Close" }).click();
  await expect(settingsOpen(page)).toHaveCount(0);
});

test("a profile page with edits asks before the breadcrumb, Esc and browser Back; Discard in the save bar puts values back", async ({
  page,
}) => {
  await go(page, "#/settings");
  await page
    .getByRole("navigation", { name: "Settings sections" })
    .getByRole("button", { name: "Profiles" })
    .click();
  await page.getByRole("link", { name: "default", exact: true }).click();
  const editor = page.getByRole("region", { name: "default" });
  await expect(
    editor.getByRole("button", { name: "Delete profile" }),
  ).toBeDisabled();
  await expect(editor).toContainText("so it can’t be deleted.");
  const size = editor.getByLabel("Largest size (MB)");
  const before = await size.inputValue();
  await size.fill("1234");
  await page.getByRole("heading", { level: 2, name: "default" }).click();

  await page.keyboard.press("Escape");
  await expect(ask(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(ask(page)).toHaveCount(0);
  await expect(size).toHaveValue("1234");

  await page.goBack();
  await expect(ask(page)).toBeVisible();
  await page.getByRole("button", { name: "Keep editing" }).click();
  await expect(page).toHaveURL(/#\/settings\/profile\/default$/);

  await page.getByRole("link", { name: "Profiles", exact: true }).click();
  await expect(ask(page)).toBeVisible();
  await page.getByRole("button", { name: "Keep editing" }).click();

  await editor.getByRole("button", { name: "Discard" }).click();
  await expect(size).toHaveValue(before);
  await page.getByRole("heading", { level: 2, name: "default" }).click();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/#\/settings$/);
});

test("after Keep editing on a typed address, Back with edits asks again", async ({
  page,
}) => {
  await editDownloads(page);
  await page.evaluate(() => (window.location.hash = "#/health"));
  await ask(page).getByRole("button", { name: "Keep editing" }).click();
  await expect(ask(page)).toHaveCount(0);

  await page.goBack();
  await expect(ask(page)).toBeVisible();
  await expect(page).toHaveURL(/#\/settings$/);
});

test("a second Back with the question open still gives focus back to the edited field on Keep editing", async ({
  page,
}) => {
  const { field } = await editDownloads(page);
  await page.goBack();
  const keep = ask(page).getByRole("button", { name: "Keep editing" });
  await expect(keep).toBeFocused();

  await page.goBack();
  await expect(ask(page)).toBeVisible();
  await keep.click();
  await expect(field).toBeFocused();
  await expect(settingsOpen(page)).toBeVisible();
});

test("the toast also says whether a saved URL's check passed, or what it rejected", async ({
  page,
}) => {
  let checks: unknown[] = [];
  await page.route(/\/api\/settings$/, async (r) => {
    if (r.request().method() !== "PATCH") return r.fallback();
    const current = await (await page.request.get("/api/settings")).json();
    return r.fulfill({ json: { ...current, checks } });
  });
  await go(page, "#/settings");
  await page
    .getByRole("navigation", { name: "Settings sections" })
    .getByRole("button", { name: "Integrations" })
    .click();
  const url = page.getByRole("textbox", { name: "Jellyfin URL" });
  const save = page.getByRole("button", { name: "Save Integrations" });

  checks = [
    { id: "jellyfin", name: "Jellyfin", status: "ok", message: "Reachable." },
  ];
  await url.fill("http://jellyfin.example.test:9000");
  await save.click();
  await expect(page.locator(".toast")).toHaveText(
    /Saved Integrations\. Jellyfin check passed\./,
  );

  checks = [
    {
      id: "jellyfin",
      name: "Jellyfin",
      status: "error",
      message: "Jellyfin refused the key.",
    },
  ];
  await url.fill("http://jellyfin.example.test:9001");
  await save.click();
  await expect(page.locator(".toast")).toHaveText(/Jellyfin refused the key\./);
});
