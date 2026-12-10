import { servers } from "./servers";
import { expect, test, type Page } from "./fixtures";

// A marquee that wants an API token: every API call without it answers 401.
test.use({ baseURL: `http://${servers.locked}` });
test.beforeEach(({ errors }) => errors.allow(401, /\/api\//));

const field = (page: Page) => page.getByLabel(/api token/i);
const locked = (page: Page) =>
  page.getByRole("heading", { name: "This marquee is locked" });

test("the lock asks for the token, refuses a wrong one, opens on the right one and remembers it", async ({
  page,
}) => {
  await page.goto("/#/grid");
  await expect(locked(page)).toBeVisible();
  await expect(field(page)).toHaveAttribute("type", "password");
  await expect(page.getByRole("searchbox")).toHaveCount(0);

  await page.keyboard.press("Escape");
  await expect(locked(page)).toBeVisible();

  await field(page).focus();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Unlock" })).toBeFocused();

  await field(page).fill("   ");
  await expect(page.getByRole("button", { name: "Unlock" })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await field(page).press("Enter");
  await expect(
    page.getByRole("alert").filter({ hasText: /token/i }),
  ).toHaveCount(0);
  await expect(locked(page)).toBeVisible();

  await field(page).fill("wrong");
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(page.getByRole("alert")).toContainText(/token/i);
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveAttribute("aria-invalid", "true");
  await expect(locked(page)).toBeVisible();

  await field(page).fill(`  ${servers.token} `);
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(page.getByRole("searchbox")).toBeVisible();
  await expect(page.locator(".cell img").first()).toBeVisible();
  await expect(locked(page)).toHaveCount(0);

  await page.reload();
  await expect(page.locator(".cell img").first()).toBeVisible();
  await expect(locked(page)).toHaveCount(0);
});

test("a typed letter lands in the token field and a click on the wall points at it", async ({
  page,
}) => {
  await page.goto("/");
  await expect(locked(page)).toBeVisible();
  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await expect(field(page)).toBeFocused();
  await page.locator("body").focus();
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  await page.keyboard.press("k");
  await expect(field(page)).toHaveValue("k");
});

for (const hash of ["#/activity", "#/health", "#/settings"]) {
  test(`${hash} asks for the token and opens itself after it`, async ({
    page,
  }) => {
    await page.goto(`/${hash}`);
    await expect(locked(page)).toBeVisible();
    await field(page).fill(servers.token);
    await page.getByRole("button", { name: "Unlock" }).click();
    await expect(locked(page)).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`${hash}$`));
  });
}

test("Health's Forget on this device asks first, Keep it keeps it, Forget locks again", async ({
  page,
}) => {
  await page.goto("/#/health");
  await field(page).fill(servers.token);
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(page.getByRole("heading", { name: "Health" })).toBeVisible();

  await page.getByRole("button", { name: /forget on this device/i }).click();
  await expect(page.getByRole("button", { name: "Keep it" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Keep it" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Health" })).toBeVisible();

  await page.getByRole("button", { name: /forget on this device/i }).click();
  await page.getByRole("button", { name: "Keep it" }).click();
  await expect(locked(page)).toHaveCount(0);

  await page.getByRole("button", { name: /forget on this device/i }).click();
  await page.getByRole("button", { name: "Forget", exact: true }).click();
  await expect(locked(page)).toBeVisible();
  await page.reload();
  await expect(locked(page)).toBeVisible();
});

test("the lock asks the network for no art, and a second refusal is announced and focused like the first", async ({
  page,
}) => {
  const art: string[] = [];
  page.on("request", (r) => {
    if (/\/api\/images\/|\.(jpe?g|png|webp)$/.test(r.url())) art.push(r.url());
  });
  await page.goto("/");
  await expect(locked(page)).toBeVisible();
  expect(art).toEqual([]);

  for (const attempt of [1, 2]) {
    await field(page).fill(`wrong-${attempt}`);
    await page.getByRole("button", { name: "Unlock" }).click();
    await expect(
      page.getByRole("alert").filter({ hasText: /token/i }),
    ).toBeVisible();
    await expect(field(page)).toBeFocused();
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  }
});
