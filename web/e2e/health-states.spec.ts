import { expect, go, test } from "./fixtures";

for (const [width, target] of [
  [1280, "bd-detail"],
  [390, "bd-line"],
] as const)
  test(`Show details points at what it unfolds at ${width}px, never at a hidden list`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    await go(page, "#/health");
    const show = page.getByRole("button", { name: /show details/i });
    await expect(show).not.toHaveAttribute("aria-controls");
    await expect(show.locator(".fold-chev")).toBeAttached();
    await show.click();
    const hide = page.getByRole("button", { name: /hide details/i });
    const id = await hide.getAttribute("aria-controls");
    await expect(page.locator(`[id="${id}"]`)).toHaveClass(new RegExp(target));
  });
