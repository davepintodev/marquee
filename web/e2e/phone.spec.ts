import { expect, go, test, type Page } from "./fixtures";

async function swipe(page: Page, from: number, to: number, dy = 10) {
  const main = page.getByRole("main");
  await main.dispatchEvent("touchstart", {
    touches: [{ identifier: 0, clientX: from, clientY: 300 }],
  });
  await main.dispatchEvent("touchend", {
    touches: [],
    changedTouches: [{ identifier: 0, clientX: to, clientY: 300 + dy }],
  });
}

test("a swipe on a title steps: left for the next title, right for the previous one, and a short or mostly vertical one stays", async ({
  page,
}) => {
  await go(page, "#/grid");
  const tiles = page
    .getByRole("list", { name: "Library titles" })
    .getByRole("button");
  await expect(tiles.nth(2)).toBeVisible();
  const [, second, third] = await Promise.all(
    [0, 1, 2].map(
      async (i) => (await tiles.nth(i).getAttribute("aria-label")) ?? "",
    ),
  );
  await tiles.nth(1).click();
  const heading = page.getByRole("heading", { level: 1 });
  const shows = async (label: string) =>
    expect
      .poll(async () => label.startsWith((await heading.textContent()) ?? "-"))
      .toBe(true);
  await shows(second);
  const at = page.url();

  await swipe(page, 300, 120);
  await shows(third);
  await swipe(page, 100, 300);
  await shows(second);
  expect(page.url()).toBe(at);

  await swipe(page, 300, 120, 200);
  await page.waitForTimeout(300);
  await shows(second);
  expect(page.url()).toBe(at);
  await swipe(page, 300, 280);
  await page.waitForTimeout(300);
  await shows(second);
  expect(page.url()).toBe(at);
});
