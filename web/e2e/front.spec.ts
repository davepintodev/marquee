import { expect, test, type Page } from "./fixtures";

const screen = (page: Page) => page.locator(".app");

async function go(page: Page, hash: string) {
  // A navigation that only changes the hash keeps the old page's state.
  await page.goto("about:blank");
  await page.goto(`/${hash}`);
}

async function wall(page: Page) {
  await page.goto("about:blank");
  await page.goto("/");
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
