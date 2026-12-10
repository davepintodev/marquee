import { expect, go, test, type Page } from "./fixtures";

type Put = { name: string; body: Record<string, unknown> };

// The fake is shared by every spec, so a save is answered here and the
// fake's profiles stay as they were.
async function edit(page: Page, name: string) {
  const puts: Put[] = [];
  await page.route(/\/api\/profiles\/[^/]+$/, async (r) => {
    if (r.request().method() !== "PUT") return r.fallback();
    const name = decodeURIComponent(r.request().url().split("/").pop()!);
    const body = r.request().postDataJSON() as Record<string, unknown>;
    puts.push({ name, body });
    const { profiles } = await (await page.request.get("/api/profiles")).json();
    const was = (profiles as { name: string }[]).find((p) => p.name === name);
    return r.fulfill({ json: { ...was, ...body, source: "saved" } });
  });
  await go(page, "#/settings");
  await page
    .getByRole("navigation", { name: "Settings sections" })
    .getByRole("button", { name: "Profiles" })
    .click();
  await page.getByRole("link", { name, exact: true }).click();
  const region = page.getByRole("region", { name });
  await expect(region).toBeVisible();
  return { region, puts };
}

const ask = (page: Page) =>
  page.getByRole("group", { name: "Discard unsaved changes?" });

test("upscaled and regraded are switches on the profile page, saved through the profiles API", async ({
  page,
}) => {
  const { region, puts } = await edit(page, "everything");
  const upscaled = region.getByRole("switch", {
    name: "Reject upscaled releases",
  });
  const regraded = region.getByRole("switch", {
    name: "Reject regraded releases",
  });
  await expect(upscaled).toBeChecked();
  await expect(regraded).not.toBeChecked();

  await upscaled.click();
  await regraded.click();
  await region.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByText(/Saved profile everything/)).toBeVisible();
  expect(puts).toHaveLength(1);
  expect(puts[0]).toMatchObject({
    name: "everything",
    body: { rejectUpscaled: false, rejectRegraded: true },
  });
  await expect(
    page
      .getByRole("region", { name: "everything" })
      .getByRole("switch", { name: "Reject regraded releases" }),
  ).toBeChecked();
});

test("a profile used by titles says a change applies to future searches only, next to Save and in the toast", async ({
  page,
}) => {
  const { region } = await edit(page, "default");
  await region.getByLabel("Largest size (MB)").fill("5000");
  await expect(page.locator(".pe-bar")).toContainText(
    "Applies to future searches only",
  );
  await region.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByText(/Saved profile default/)).toContainText(
    "future searches only",
  );
});

test("an unused profile does not claim the future-searches note", async ({
  page,
}) => {
  const { region } = await edit(page, "everything");
  await region.getByLabel("Smallest size (MB)").fill("7");
  await expect(
    region.getByRole("button", { name: "Save profile" }),
  ).toBeVisible();
  await expect(region).not.toContainText("future searches");
});

test("Close, a section tab and the search with unsaved edits ask first", async ({
  page,
}) => {
  const { region } = await edit(page, "everything");
  await region.getByLabel("Smallest size (MB)").fill("7");
  const keep = () => ask(page).getByRole("button", { name: "Keep editing" });

  await page.getByRole("button", { name: "Close" }).click();
  await keep().click();
  const downloads = page
    .getByRole("navigation", { name: "Settings sections" })
    .getByRole("button", { name: "Downloads" });
  await downloads.click();
  await keep().click();
  await expect(region).toBeVisible();

  const search = page.getByRole("textbox", { name: "Search settings" });
  await search.fill("r");
  await keep().click();
  await expect(search).toHaveValue("");

  await downloads.click();
  await ask(page).getByRole("button", { name: "Discard" }).click();
  await expect(
    page.getByRole("heading", { level: 2, name: "Downloads" }),
  ).toBeVisible();
});

test("a reload with unsaved edits is held by the browser's own question", async ({
  page,
}) => {
  const { region } = await edit(page, "everything");
  await region.getByLabel("Smallest size (MB)").fill("7");
  const asked = new Promise<string>((resolve) =>
    page.once("dialog", (d) => {
      resolve(d.type());
      void d.dismiss();
    }),
  );
  // Chromium only asks before unload after the page saw a real gesture.
  await page.getByRole("heading", { level: 1 }).first().click();
  void page.reload().catch(() => {});
  expect(await asked).toBe("beforeunload");
  await expect(region.getByLabel("Smallest size (MB)")).toHaveValue("7");
});

test("every control on the profile page is a labelled button, switch or field, and there is no native select", async ({
  page,
}) => {
  const { region } = await edit(page, "default");
  for (const b of await region.getByRole("button").all())
    expect(
      (
        (await b.getAttribute("aria-label")) ??
        (await b.textContent()) ??
        ""
      ).trim().length,
    ).toBeGreaterThan(0);
  for (const s of await region.getByRole("switch").all())
    await expect(s).toHaveAccessibleName(/^(Accept|Reject) /);
  await expect(region.locator("select")).toHaveCount(0);
});
