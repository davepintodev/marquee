import { reshape } from "./reshape";
import { expect, go, test, type Page } from "./fixtures";

const screen = (page: Page) => page.locator(".app");

async function wall(page: Page) {
  await go(page, "");
  await expect(page.locator(".ptile[data-shape] img").first()).toBeVisible();
  await expect(screen(page)).toHaveAttribute("data-screen", "front");
}

test("wall tiles are named by title and year, portraits show the poster and wide ones the backdrop", async ({
  page,
}) => {
  await wall(page);
  const tile = page.getByRole("button", { name: "Project Hail Mary (2026)" });
  await expect(tile.first()).toBeVisible();
  const srcs = await page
    .locator(".ptile[data-shape]")
    .evaluateAll((els) =>
      els.map((el) => [
        (el as HTMLElement).dataset.shape,
        el.querySelector("img")!.getAttribute("src"),
      ]),
    );
  for (const [shape, src] of srcs)
    expect(src).toContain(shape === "portrait" ? "/poster/" : "/backdrop/");
});

test("Esc on the wall does nothing, and the wall is inert behind an opened title", async ({
  page,
}) => {
  await wall(page);
  await page.keyboard.press("Escape");
  await expect(screen(page)).toHaveAttribute("data-screen", "front");

  await page
    .getByRole("button", { name: "Project Hail Mary (2026)" })
    .first()
    .click();
  await expect(
    page.getByRole("heading", { name: "Project Hail Mary", level: 1 }),
  ).toBeVisible();
  await expect(page.locator(".front")).toHaveAttribute("inert", "");
});

test("a title opened from the wall goes back to the grid, and the browser's back then reaches the wall", async ({
  page,
}) => {
  await wall(page);
  await page
    .getByRole("button", { name: "Project Hail Mary (2026)" })
    .first()
    .click();
  await page.getByRole("main").getByRole("button", { name: "Back" }).click();
  await expect(screen(page)).toHaveAttribute("data-screen", "grid");
  await expect(page.locator(".ts")).toHaveCount(0);
  await page.goBack();
  await expect(screen(page)).toHaveAttribute("data-screen", "front");
});

test("Esc closes the top layer first: the title's page, then the search, then the app", async ({
  page,
}) => {
  await wall(page);
  await page.keyboard.type("dune");
  const results = page.getByRole("list", { name: "Results" });
  await results.getByRole("button", { name: /^Dune: Part Two/ }).click();
  await expect(
    page.getByRole("heading", { name: "Dune: Part Two", level: 1 }),
  ).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(page.locator(".ts")).toHaveCount(0);
  await expect(page.getByRole("searchbox")).toHaveValue("dune");
  await expect(results).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("searchbox")).toHaveValue("");
  await expect(screen(page)).toHaveAttribute("data-screen", "grid");
  await page.keyboard.press("Escape");
  await expect(screen(page)).toHaveAttribute("data-screen", "front");
});

test("typing while a title's page is open neither searches nor leaves the page", async ({
  page,
}) => {
  await page.goto("/#/title/movie-687163");
  const heading = page.getByRole("heading", {
    name: "Project Hail Mary",
    level: 1,
  });
  await expect(heading).toBeVisible();
  await page.keyboard.type("xy");
  await expect(heading).toBeVisible();
  await expect(page.getByRole("searchbox")).toHaveValue("");
});

test("the logo returns to the wall from the grid, with the search cleared", async ({
  page,
}) => {
  const logo = page.getByRole("link", { name: "marquee, home" });
  await go(page, "#/grid");
  await page.getByRole("searchbox").fill("dune");
  await logo.click();
  await expect(screen(page)).toHaveAttribute("data-screen", "front");
  await expect(page.getByRole("searchbox")).toHaveValue("");
});

test("a modified click on the logo is left to the browser", async ({
  page,
  errors,
}) => {
  await go(page, "#/grid");
  const opened = page.context().waitForEvent("page");
  await page
    .getByRole("link", { name: "marquee, home" })
    .click({ modifiers: ["ControlOrMeta"] });
  await errors.watch(await opened);
  await expect(screen(page)).toHaveAttribute("data-screen", "grid");
});

test("modified keys and keys that are not characters leave the wall alone", async ({
  page,
}) => {
  await wall(page);
  for (const key of [
    "Control+d",
    "Meta+d",
    "Alt+d",
    "Shift",
    "ArrowDown",
    "Tab",
  ])
    await page.keyboard.press(key);
  await expect(screen(page)).toHaveAttribute("data-screen", "front");
});

test("Enter on a focused poster opens its title, not the app, and Back focuses its tile in the grid", async ({
  page,
}) => {
  await wall(page);
  const poster = page
    .getByRole("button", { name: "Project Hail Mary (2026)" })
    .first();
  await poster.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#\/title\/movie-687163$/);
  await page.getByRole("main").getByRole("button", { name: "Back" }).click();
  await expect(screen(page)).toHaveAttribute("data-screen", "grid");
  await expect(
    page
      .getByRole("list", { name: "Library titles" })
      .getByRole("button", { name: /^Project Hail Mary/ }),
  ).toBeFocused();
});

test("back on the wall nothing of the app keeps focus, so Enter walks in again; an app opened by address also leaves by Esc", async ({
  page,
}) => {
  await wall(page);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("searchbox")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(screen(page)).toHaveAttribute("data-screen", "front");
  expect(
    await page.evaluate(() => document.activeElement === document.body),
  ).toBe(true);
  await page.keyboard.press("Enter");
  await expect(screen(page)).toHaveAttribute("data-screen", "grid");

  await go(page, "#/grid");
  await expect(screen(page)).toHaveAttribute("data-screen", "grid");
  await page.keyboard.press("Escape");
  await expect(screen(page)).toHaveAttribute("data-screen", "front");
});

test("the logo is the outlined wordmark, a link home by its name", async ({
  page,
}) => {
  await wall(page);
  await page.keyboard.press("Enter");
  const logo = page.getByRole("link", { name: "marquee, home" });
  await expect(logo).toHaveAttribute("href", "#/");
  await expect(logo.locator("svg path").first()).toBeAttached();
});

for (const scheme of ["light", "dark"] as const)
  test(`in the ${scheme} theme the logo's letters take the text colour and its dot the accent, and only the link names marquee`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await go(page, "#/grid");
    const logo = page.getByRole("link", { name: "marquee, home" });
    await expect(logo).toBeVisible();
    const marks = logo.locator("svg");
    await expect(marks).toHaveCount(2);
    for (const m of await marks.all())
      await expect(m).toHaveAttribute("aria-hidden", "true");
    const paint = await logo.evaluate((a) => {
      const fill = (sel: string) =>
        getComputedStyle(a.querySelector(sel)!).fill;
      const probe = document.createElement("i");
      probe.style.color = "var(--acc)";
      a.append(probe);
      const accent = getComputedStyle(probe).color;
      probe.remove();
      return {
        text: getComputedStyle(a).color,
        letters: fill("svg path"),
        dot: fill(".mark-dot"),
        accent,
      };
    });
    expect(paint.letters).toBe(paint.text);
    expect(paint.dot).toBe(paint.accent);
    expect(paint.dot).not.toBe(paint.text);
  });

for (const key of [" ", "/"])
  test(`${JSON.stringify(key)} on the wall opens the app screen with an empty search`, async ({
    page,
  }) => {
    await wall(page);
    await page.keyboard.press(key === " " ? "Space" : "Slash");
    await expect(screen(page)).toHaveAttribute("data-screen", "grid");
    await expect(page.getByRole("searchbox")).toHaveValue("");
  });

test("a wall tile whose title has no release year is named by the title alone", async ({
  page,
}) => {
  let names: string[] = [];
  await reshape(page, /\/api\/wall(\?|$)/, (w) => {
    const items = w.items as { title: Record<string, unknown> }[];
    for (const i of items.slice(0, 2)) i.title.year = 0;
    names = items.slice(0, 2).map((i) => i.title.title as string);
    return w;
  });
  await wall(page);
  const labels = await page
    .locator(".ptile[data-shape]")
    .evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")!));
  for (const name of names) {
    const mine = labels.filter((l) => l === name || l.startsWith(`${name},`));
    expect(mine.length, name).toBeGreaterThan(0);
  }
  expect(labels.filter((l) => / \(0\)/.test(l))).toEqual([]);
});

test("a touch pointer and the pointer over the words themselves leave the words' colour as it was", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator(".ptile[data-shape] img").first()).toBeVisible();
  const slot = page.locator(".slot-text");
  const hue = () =>
    slot.evaluate((e) => (e as HTMLElement).style.getPropertyValue("--th"));
  await expect.poll(hue).not.toBe("");
  const rest = await hue();
  const wall = page.getByRole("region", { name: "Posters" });
  const view = page.viewportSize()!;

  let other: { x: number; y: number } | null = null;
  const frames = page.locator(".ptile[data-shape] .ptile-frame");
  for (let i = 0; i < (await frames.count()) && !other; i++) {
    const b = await frames.nth(i).boundingBox();
    if (!b || b.x < 0 || b.y < 0 || b.x + b.width > view.width) continue;
    if (b.y + b.height > view.height) continue;
    const at = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    await page.mouse.move(at.x, at.y);
    await page.waitForTimeout(150);
    if ((await hue()) !== rest) other = at;
  }
  expect(other, "a poster with another hue").not.toBeNull();
  await wall.dispatchEvent("pointerout", {
    pointerType: "mouse",
    relatedTarget: null,
  });
  await expect.poll(hue).toBe(rest);

  await wall.dispatchEvent("pointermove", {
    pointerType: "touch",
    clientX: other!.x,
    clientY: other!.y,
  });
  await slot.hover();
  await slot.dispatchEvent("pointermove", {
    pointerType: "mouse",
    clientX: other!.x,
    clientY: other!.y,
  });
  await page.waitForTimeout(150);
  expect(await hue()).toBe(rest);
});
