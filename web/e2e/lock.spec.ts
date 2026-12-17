import { token } from "./servers";
import { afterPaint, expect, test, type Page } from "./fixtures";

// A marquee that wants an API token: every API call without it answers 401.
test.use({ server: "locked" });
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

  await field(page).fill(`  ${token} `);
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
    await field(page).fill(token);
    await page.getByRole("button", { name: "Unlock" }).click();
    await expect(locked(page)).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`${hash}$`));
  });
}

test("the Settings Forget on this device asks first, Keep it keeps it, Forget locks again", async ({
  page,
}) => {
  await page.goto("/#/settings");
  await field(page).fill(token);
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();

  await page.getByRole("button", { name: "Server", exact: true }).click();
  await page.getByRole("button", { name: /forget on this device/i }).click();
  await expect(page.getByRole("button", { name: "Keep it" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Keep it" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();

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

const line = (page: Page) => page.getByText("Unlock to continue.");
const form = (page: Page) => page.locator(".unlock");
const wallCorner = (page: Page) =>
  page.locator("body").click({ position: { x: 5, y: 5 } });

test("while the token is checked the field is read-only and a second submit sends nothing; once accepted the button says Unlocked", async ({
  page,
}) => {
  await page.goto("/");
  await expect(locked(page)).toBeVisible();
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  let sent = 0;
  await page.route(/\/api\//, async (r) => {
    sent++;
    await held;
    return r.fallback();
  });
  await field(page).fill(token);
  await field(page).press("Enter");
  const checking = page.getByRole("button", { name: "Unlocking…" });
  await expect(checking).toHaveAttribute("aria-disabled", "true");
  await expect(field(page)).toHaveAttribute("readonly", "");
  await expect.poll(() => sent).toBeGreaterThan(0);
  const before = sent;
  await field(page).press("Enter");
  expect(sent).toBe(before);

  release();
  await expect(page.getByRole("button", { name: "Unlocked" })).toBeVisible();
  await expect(page.locator(".screen")).toHaveAttribute("data-phase", "open");
});

test("a click on the wall shows the line and shakes the field, a second click shakes it again, a click inside the form does neither", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/");
  await expect(locked(page)).toBeVisible();
  await locked(page).click();
  await field(page).click();
  await expect(line(page)).toHaveCount(0);
  await expect(form(page)).not.toHaveAttribute("data-nudge", /.*/);

  await wallCorner(page);
  await expect(line(page)).toBeVisible();
  const first = await form(page).getAttribute("data-nudge");
  expect(first).not.toBeNull();
  await wallCorner(page);
  await expect(form(page)).not.toHaveAttribute("data-nudge", first!);
});

test("typing clears the line at once, and sending a token puts it away for the refusal", async ({
  page,
}) => {
  await page.goto("/");
  await expect(locked(page)).toBeVisible();
  await wallCorner(page);
  await expect(line(page)).toBeVisible();
  await page.keyboard.type("w");
  await expect(line(page)).toHaveCount(0);

  await wallCorner(page);
  await expect(line(page)).toBeVisible();
  await field(page).press("Enter");
  await expect(
    page.getByRole("alert").filter({ hasText: /token/i }),
  ).toBeVisible();
  await expect(line(page)).toHaveCount(0);
});

test("a key meant for a control, a shortcut or a bare modifier is left alone; a shifted letter lands in the field", async ({
  page,
}) => {
  await page.goto("/");
  await expect(locked(page)).toBeVisible();
  const unlock = page.getByRole("button", { name: "Unlock" });
  await unlock.focus();
  await page.keyboard.press("Enter");
  await expect(unlock).toBeFocused();
  await expect(line(page)).toHaveCount(0);

  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  for (const key of ["Control+r", "Tab"]) {
    await page.keyboard.press(key);
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  }
  for (const key of ["Shift", "CapsLock", "Control", "Alt", "Meta"])
    await page.keyboard.press(key);
  await expect(field(page)).not.toBeFocused();
  await expect(line(page)).toHaveCount(0);

  await page.keyboard.press("Shift+A");
  await expect(field(page)).toBeFocused();
  await expect(line(page)).toHaveCount(0);
});

test("with reduced motion a click on the wall shows the line and the field does not shake", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(locked(page)).toBeVisible();
  await wallCorner(page);
  await expect(line(page)).toBeVisible();
  await expect(field(page)).toBeFocused();
  await expect(form(page)).not.toHaveAttribute("data-nudge", /.*/);
});

test("with a mouse the words take the colour of the tile under the pointer, then go back to rest", async ({
  page,
}) => {
  await page.goto("/");
  await expect(locked(page)).toBeVisible();
  const slot = page.locator(".uslot");
  const hue = (el: typeof slot) =>
    el.evaluate((e) => (e as HTMLElement).style.getPropertyValue("--th"));
  const rest = await hue(slot);
  const target = await page.locator(".utile").evaluateAll((tiles, rest) => {
    const s = document.querySelector(".uslot")!.getBoundingClientRect();
    const t = (tiles as HTMLElement[]).find((t) => {
      const b = t.getBoundingClientRect();
      const apart =
        b.right <= s.left ||
        s.right <= b.left ||
        b.bottom <= s.top ||
        s.bottom <= b.top;
      const onScreen =
        b.left >= 0 &&
        b.top >= 0 &&
        b.right <= innerWidth &&
        b.bottom <= innerHeight;
      return apart && onScreen && t.style.getPropertyValue("--th") !== rest;
    })!;
    const b = t.getBoundingClientRect();
    return {
      x: b.left + b.width / 2,
      y: b.top + b.height / 2,
      h: t.style.getPropertyValue("--th"),
    };
  }, rest);
  await page.mouse.move(target.x, target.y);
  await expect.poll(() => hue(slot)).toBe(target.h);

  await page
    .locator(".screen")
    .dispatchEvent("pointerout", { pointerType: "mouse", relatedTarget: null });
  await expect.poll(() => hue(slot)).toBe(rest);
});

test("a touch pointer and a mouse over the form itself leave the words' colour as it was", async ({
  page,
}) => {
  await page.goto("/");
  await expect(locked(page)).toBeVisible();
  const slot = page.locator(".uslot");
  const hue = () =>
    slot.evaluate((e) => (e as HTMLElement).style.getPropertyValue("--th"));
  const rest = await hue();
  const other = await page.locator(".utile").evaluateAll((tiles, rest) => {
    const t = (tiles as HTMLElement[]).find(
      (t) => t.style.getPropertyValue("--th") !== rest,
    )!;
    const b = t.getBoundingClientRect();
    return { x: b.left + 5, y: b.top + 5 };
  }, rest);
  await page.locator(".screen").dispatchEvent("pointermove", {
    pointerType: "touch",
    clientX: other.x,
    clientY: other.y,
  });
  await locked(page).hover();
  await afterPaint(page);
  expect(await hue()).toBe(rest);
});

test("a first visit has a valid field with no error to point at", async ({
  page,
}) => {
  await page.goto("/");
  await expect(locked(page)).toBeVisible();
  await expect(field(page)).not.toHaveAttribute("aria-invalid", /.*/);
  await expect(field(page)).not.toHaveAttribute("aria-describedby", /.*/);
});

test("Esc while unlocking onto a page does not close the page", async ({
  page,
}) => {
  await page.goto("/#/health");
  await expect(locked(page)).toBeVisible();
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  await page.route(/\/api\//, async (r) => {
    await held;
    return r.fallback();
  });
  await field(page).fill(token);
  await field(page).press("Enter");
  await expect(page.getByRole("button", { name: "Unlocking…" })).toBeVisible();
  await page.keyboard.press("Escape");
  release();
  await expect(locked(page)).toHaveCount(0);
  await expect(page).toHaveURL(/#\/health$/);
  await expect(
    page.getByRole("heading", { name: "Health", level: 1 }),
  ).toBeVisible();
});

for (const [width, height] of [
  [1280, 800],
  [390, 844],
  [320, 568],
])
  test(`at ${width}×${height} the form stays on screen and every tile carries 5px of padding`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/");
    await expect(locked(page)).toBeVisible();
    const form = (await page.locator(".uslot").boundingBox())!;
    expect(form.x).toBeGreaterThanOrEqual(0);
    expect(form.y).toBeGreaterThanOrEqual(0);
    expect(form.x + form.width).toBeLessThanOrEqual(width);
    expect(form.y + form.height).toBeLessThanOrEqual(height);
    const pads = await page
      .locator(".utile")
      .evaluateAll((ts) => [
        ...new Set(ts.map((t) => getComputedStyle(t).padding)),
      ]);
    expect(pads).toEqual(["5px"]);
  });

const tintOf = (page: Page, sel: string) =>
  page.locator(sel).evaluate((e) => ({
    h: (e as HTMLElement).style.getPropertyValue("--th"),
    s: (e as HTMLElement).style.getPropertyValue("--ts"),
  }));

test("at rest the last word takes the most colourful tile beside the words", async ({
  page,
}) => {
  await page.goto("/");
  await expect(locked(page)).toBeVisible();
  const beside = await page.evaluate(() => {
    const s = document.querySelector(".uslot")!.getBoundingClientRect();
    return [...document.querySelectorAll<HTMLElement>(".utile")]
      .filter((t) => {
        const b = t.getBoundingClientRect();
        return (
          b.left < s.right + 12 &&
          b.right > s.left - 12 &&
          b.top < s.bottom + 12 &&
          b.bottom > s.top - 12
        );
      })
      .map((t) => ({
        h: t.style.getPropertyValue("--th"),
        s: parseInt(t.style.getPropertyValue("--ts")),
      }));
  });
  expect(beside.length).toBeGreaterThan(2);
  const got = await tintOf(page, ".uslot");
  expect(parseInt(got.s)).toBe(Math.max(...beside.map((t) => t.s)));
  expect(beside.map((t) => t.h)).toContain(got.h);
});

test("the words keep their resting colour when the tile that was hovered leaves on resize", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(locked(page)).toBeVisible();
  const rest = await tintOf(page, ".uslot");

  await page.setViewportSize({ width: 1280, height: 800 });
  const last = page.locator(".utile").last();
  const b = (await last.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await expect.poll(() => tintOf(page, ".uslot")).not.toEqual(rest);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => tintOf(page, ".uslot")).toEqual(rest);
});
