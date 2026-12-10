import type { Page } from "./fixtures";

export async function reshape(
  page: Page,
  url: RegExp,
  change: (body: Record<string, unknown>) => unknown,
) {
  await page.route(url, async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    // A read still on its way when the test ends has nobody left to answer.
    const answer = await route.fetch().catch((e: Error) => {
      if (/Test ended|closed/.test(e.message)) return null;
      throw e;
    });
    if (!answer) return;
    await route.fulfill({
      response: answer,
      json: change(await answer.json()),
    });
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
