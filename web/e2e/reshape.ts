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

// Activity drawn from a queue, history and library the test writes, with
// the live stream quiet so nothing else moves them.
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

// Another spec may add the title to the shared fake; answering its read
// with the contract's 404 keeps it outside the library for this test.
export const outside = (page: Page, id: string) =>
  page.route(new RegExp(`/api/titles/${id}$`), (r) =>
    r.request().method() === "GET"
      ? r.fulfill({
          status: 404,
          json: { error: "no such title in the library" },
        })
      : r.fallback(),
  );
