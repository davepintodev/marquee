import type { Page } from "./fixtures";

// The fake answers one way; these pages are drawn from answers the test
// shapes, on top of the fake's own.
export async function reshape(
  page: Page,
  url: RegExp,
  change: (body: Record<string, unknown>) => unknown,
) {
  await page.route(url, async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const answer = await route.fetch();
    await route.fulfill({
      response: answer,
      json: change(await answer.json()),
    });
  });
}
