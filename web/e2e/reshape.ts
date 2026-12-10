import type { Page } from "./fixtures";

export async function reshape(
  page: Page,
  url: RegExp,
  change: (body: Record<string, unknown>) => unknown,
) {
  await page.route(url, async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    try {
      const answer = await route.fetch();
      await route.fulfill({
        response: answer,
        json: change(await answer.json()),
      });
    } catch (e) {
      // A read still on its way when the test ends has nobody left to answer.
      if (!/Test ended|closed|disposed/.test((e as Error).message)) throw e;
    }
  });
}

// The fake's live stream moves downloads on its own; silenced, it cannot
// redraw a row either.
export const quietStream = (page: Page) =>
  page.route(/\/api\/events$/, (r) =>
    r.fulfill({
      headers: { "content-type": "text/event-stream" },
      body: "retry: 600000\n\n",
    }),
  );

export type Queue = {
  downloads: Record<string, unknown>[];
  paused?: boolean;
  history?: Record<string, unknown>[];
  titles?: Record<string, unknown>[];
};

export async function serveQueue(page: Page, world: Queue) {
  await quietStream(page);
  const get = (url: RegExp, body: () => unknown) =>
    page.route(url, (r) =>
      r.request().method() === "GET"
        ? r.fulfill({ json: body() })
        : r.fallback(),
    );
  await get(/\/api\/downloads$/, () => ({
    downloads: world.downloads,
    paused: world.paused ?? false,
  }));
  await get(/\/api\/history(\?|$)/, () => ({ history: world.history ?? [] }));
  await get(/\/api\/titles$/, () => ({ titles: world.titles ?? [] }));
}
