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
  await expect(sources.getByLabel("OMDb key", { exact: true })).toBeFocused();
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

test("Cancel returns a new profile to the list after keeping edits on a typed address", async ({
  page,
}) => {
  await go(page, "#/settings");
  await page.getByRole("button", { name: "Profiles", exact: true }).click();
  const add = page.getByRole("button", { name: "New profile" });
  await add.click();
  const draft = page.getByRole("region", { name: "New profile" });
  await draft.getByLabel("Name").fill("Movies");
  await page.evaluate(() => (window.location.hash = "#/activity"));
  await ask(page).getByRole("button", { name: "Keep editing" }).click();
  await draft.getByRole("button", { name: "Cancel" }).click();
  await expect(ask(page)).toHaveCount(0);
  await expect(page).toHaveURL(/#\/settings$/);
  await expect(add).toBeFocused();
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

test("a new profile starts from a copy or empty, and Save without a name says what is missing", async ({
  page,
}) => {
  await go(page, "#/settings/new-profile");
  const fresh = page.getByRole("region", { name: "New profile" });
  const start = fresh.getByLabel("Start from");
  await expect(start).toHaveValue("default");
  const on = fresh.getByRole("list", {
    name: "Accepted qualities, best first",
  });
  await expect(on.getByRole("switch").first()).toBeChecked();

  await start.selectOption({ label: "Empty" });
  await expect(on.getByRole("switch")).toHaveCount(0);

  await fresh.getByRole("button", { name: "Save profile" }).click();
  const name = fresh.getByLabel("Name");
  await expect(name).toBeFocused();
  await expect(name).toHaveAttribute("aria-invalid", "true");
  await expect(fresh.getByText("Give it a name.")).toBeVisible();
  await name.fill("x");
  await expect(fresh.getByText("Give it a name.")).toHaveCount(0);
});

test("a new profile started from Empty and saved with a name says it needs a quality", async ({
  page,
  errors,
}) => {
  errors.allow(400, /\/api\/profiles$/);
  await go(page, "#/settings/new-profile");
  const fresh = page.getByRole("region", { name: "New profile" });
  await fresh.getByLabel("Start from").selectOption({ label: "Empty" });
  await fresh.getByLabel("Name").fill("bare");
  await fresh.getByRole("button", { name: "Save profile" }).click();
  await expect(fresh.getByText(/needs at least one quality/i)).toBeVisible();
  await expect(page).toHaveURL(/#\/settings\/new-profile$/);
});

test("a new profile with a name asks before browser Back and keeps its draft over a reload question", async ({
  page,
}) => {
  await go(page, "#/settings");
  await page.getByRole("button", { name: "Profiles", exact: true }).click();
  await page.getByRole("button", { name: "New profile" }).click();
  const name = page
    .getByRole("region", { name: "New profile" })
    .getByLabel("Name");
  await name.fill("Kids");

  await page.goBack();
  await expect(ask(page)).toBeVisible();
  await expect(page).toHaveURL(/#\/settings\/new-profile$/);
  await page.getByRole("button", { name: "Keep editing" }).click();
  await expect(name).toHaveValue("Kids");

  const asked = new Promise<string>((resolve) =>
    page.once("dialog", (d) => {
      resolve(d.type());
      void d.dismiss();
    }),
  );
  void page.reload().catch(() => {});
  expect(await asked).toBe("beforeunload");
  await expect(name).toHaveValue("Kids");
});

test("changing Start from with edits asks first; Keep editing keeps them, Discard starts over", async ({
  page,
}) => {
  await go(page, "#/settings/new-profile");
  const fresh = page.getByRole("region", { name: "New profile" });
  const start = fresh.getByLabel("Start from");
  const on = fresh.getByRole("list", {
    name: "Accepted qualities, best first",
  });
  await expect(on.getByRole("switch").first()).toBeVisible();
  const before = await on.getByRole("switch").count();
  await on.getByRole("switch").first().click();
  await expect(on.getByRole("switch")).toHaveCount(before - 1);

  await start.selectOption({ label: "Empty" });
  await expect(ask(page)).toBeVisible();
  await page.getByRole("button", { name: "Keep editing" }).click();
  await expect(start).toHaveValue("default");
  await expect(on.getByRole("switch")).toHaveCount(before - 1);

  await start.selectOption({ label: "Empty" });
  await page.getByRole("button", { name: "Discard" }).click();
  await expect(start).toHaveValue("");
  await expect(on.getByRole("switch")).toHaveCount(0);
  await expect(page).toHaveURL(/#\/settings\/new-profile$/);
});

test("a language picker leads with the name, adds by Enter, closes on Esc without leaving, and lists picks best first", async ({
  page,
}) => {
  await go(page, "#/settings/new-profile");
  const fresh = page.getByRole("region", { name: "New profile" });
  const subs = fresh.getByRole("combobox", { name: /subtitle language/i });
  await subs.fill("span");
  const options = page.getByRole("listbox", { name: /Subtitle/ });
  await expect(options.getByRole("option").first()).toHaveText(
    /^Spanish\s*es$/,
  );
  await expect(options.locator("mark").first()).toHaveText("Span");
  await subs.press("ArrowDown");
  await subs.press("Enter");
  await subs.fill("eng");
  await subs.press("Enter");
  const picked = fresh.getByRole("list", { name: /Subtitle languages/ });
  await expect(picked.locator(".pe-q-name")).toHaveText([
    "Latin American Spanish",
    "English",
  ]);

  await subs.fill("fr");
  await expect(options).toBeVisible();
  await subs.press("Escape");
  await expect(options).toBeHidden();
  await expect(fresh).toBeVisible();
  await expect(page).toHaveURL(/#\/settings\/new-profile$/);

  await picked.getByRole("button", { name: /^Move English/ }).press("ArrowUp");
  await expect(picked.locator(".pe-q-name")).toHaveText([
    "English",
    "Latin American Spanish",
  ]);
  await picked.getByRole("button", { name: "Remove English" }).click();
  await expect(picked.locator(".pe-q-name")).toHaveText([
    "Latin American Spanish",
  ]);
});

const qualities = (page: Page) =>
  page.getByRole("list", { name: "Accepted qualities, best first" });

async function grabRow(page: Page, index: number) {
  const row = qualities(page).locator(".pe-q-name").nth(index);
  const box = (await row.boundingBox())!;
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x, at.y + 8);
  await expect(page.locator(".pe-lifted")).toHaveCount(1);
  return at;
}

test("a quality row dragged by its name lifts out and drops into its new slot", async ({
  page,
}) => {
  await go(page, "#/settings/new-profile");
  const names = qualities(page).locator(".pe-q-name");
  const first = (await names.first().textContent())!;
  const at = await grabRow(page, 0);
  for (let i = 1; i <= 6; i++) await page.mouse.move(at.x, at.y + i * 16);
  await page.mouse.up();
  await expect(page.locator(".pe-lifted")).toHaveCount(0);
  await expect(names.first()).not.toHaveText(first);
  const rank = (await names.allTextContents()).indexOf(first) + 1;
  expect(rank).toBeGreaterThan(1);
  await expect(page.getByText(`${first} moved to rank ${rank} of`)).toHaveCount(
    1,
  );
});

test("a fast drag keeps the row and drops it where the pointer lands", async ({
  page,
}) => {
  await go(page, "#/settings/new-profile");
  const names = qualities(page).locator(".pe-q-name");
  const first = (await names.first().textContent())!;
  const at = await grabRow(page, 0);
  const target = (await names.nth(4).boundingBox())!;
  await page.mouse.move(at.x, target.y + target.height / 2 + 4, { steps: 2 });
  await page.mouse.up();
  await expect(page.locator(".pe-lifted")).toHaveCount(0);
  await expect(names.nth(4)).toHaveText(first);
});

test("a drag dropped after the page scrolls lands on the row under the pointer", async ({
  page,
}) => {
  await go(page, "#/settings/new-profile");
  const names = qualities(page).locator(".pe-q-name");
  const first = (await names.first().textContent())!;
  const at = await grabRow(page, 0);
  await page.mouse.move(at.x, at.y + 9);
  const step = await names
    .first()
    .evaluate((el) => el.closest("li")!.getBoundingClientRect().height);
  await page.evaluate((by) => {
    (document.querySelector(".page-layer") as HTMLElement).scrollTop += by;
  }, step);
  await page.mouse.up();
  await expect(page.locator(".pe-lifted")).toHaveCount(0);
  await expect(names.nth(1)).toHaveText(first);
});

test("Esc mid-drag puts the row back where it was and keeps the page open", async ({
  page,
}) => {
  await go(page, "#/settings/new-profile");
  const names = qualities(page).locator(".pe-q-name");
  await expect(names.first()).toBeVisible();
  const before = await names.allTextContents();
  const at = await grabRow(page, 0);
  await page.mouse.move(at.x, at.y + 100);
  await page.keyboard.press("Escape");
  await expect(page.locator(".pe-lifted")).toHaveCount(0);
  await page.mouse.up();
  await expect(names).toHaveText(before);
  await expect(page).toHaveURL(/#\/settings\/new-profile$/);
  await expect(
    page.getByRole("group", { name: "Discard unsaved changes?" }),
  ).toHaveCount(0);
});

test("a pointer that leaves the window mid-drag and lets go there leaves nothing lifted", async ({
  page,
}) => {
  await go(page, "#/settings/new-profile");
  await grabRow(page, 0);
  await page.mouse.move(-40, -40, { steps: 4 });
  await page.mouse.up();
  await expect(page.locator(".pe-lifted")).toHaveCount(0);
  await expect(qualities(page).locator('[data-dragging="true"]')).toHaveCount(
    0,
  );
});

test("a window that loses focus mid-drag drops nothing and keeps the order", async ({
  page,
}) => {
  await go(page, "#/settings/new-profile");
  const names = qualities(page).locator(".pe-q-name");
  await expect(names.first()).toBeVisible();
  const before = await names.allTextContents();
  const at = await grabRow(page, 0);
  await page.mouse.move(at.x, at.y + 100, { steps: 4 });
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await expect(page.locator(".pe-lifted")).toHaveCount(0);
  await page.mouse.up();
  await expect(names).toHaveText(before);
  await expect(page).toHaveURL(/#\/settings\/new-profile$/);
});

test("a press on a row's switch toggles it and lifts nothing", async ({
  page,
}) => {
  await go(page, "#/settings/new-profile");
  const toggle = qualities(page).getByRole("switch").first();
  await toggle.click();
  await expect(page.locator(".pe-lifted")).toHaveCount(0);
  await expect(
    page
      .getByRole("list", { name: "Qualities that are off" })
      .getByRole("switch"),
  ).not.toHaveCount(0);
});
