import { get, type IncomingMessage } from "node:http";
import type { Response } from "@playwright/test";
import { expect, test } from "./fixtures";

const assetOf = (r: Response) =>
  new URL(r.url()).pathname.startsWith("/assets/");

test("built assets are immutable and gzipped, and the entry chunk leaves the screens out", async ({
  page,
}) => {
  const assets: Response[] = [];
  page.on("response", (r) => assetOf(r) && assets.push(r));
  await page.goto("/#/grid");
  await expect(page.getByRole("searchbox")).toBeVisible();

  const scripts = assets.filter((r) => r.url().endsWith(".js"));
  expect(scripts.length).toBeGreaterThan(0);
  for (const r of assets) {
    const h = await r.allHeaders();
    expect(h["cache-control"], r.url()).toBe(
      "public, max-age=31536000, immutable",
    );
    expect(h["content-encoding"], r.url()).toBe("gzip");
  }
  for (const r of scripts) {
    expect((await r.body()).length, r.url()).toBeLessThan(500_000);
    expect(r.url()).not.toMatch(
      /\/(Settings|ProfileEditor|Activity|Health|TitleScreen|PersonScreen|Explore|Discover)-/,
    );
  }
  const bytes = await Promise.all(
    scripts.map(async (r) => (await r.body()).toString("utf8")),
  );
  const initial = bytes.join("\n");
  // One string only a lazy screen holds each: dnd-kit lives in Settings.
  for (const inScreen of [
    "To pick up a draggable item",
    "Every check passed.",
    "update Activity. Check that the server",
    "load this person. Go back",
    "Choose a release below.",
    "No series to explore right now.",
  ])
    expect(initial, inScreen).not.toContain(inScreen);
});

test("a screen's code is fetched when the screen opens", async ({ page }) => {
  await page.goto("/#/grid");
  await expect(page.getByRole("searchbox")).toBeVisible();
  const chunk = page.waitForResponse(
    (r) => assetOf(r) && /\/Settings-[^/]+\.js$/.test(r.url()),
  );
  await page
    .getByRole("navigation", { name: "Pages" })
    .getByRole("link", { name: "Settings" })
    .click();
  await chunk;
  await expect(
    page.getByRole("heading", { name: "Settings", level: 1 }),
  ).toBeVisible();
});

test("the page and the API answers are gzipped, and the event stream and images are not", async ({
  page,
  baseURL,
}) => {
  await page.goto("/#/grid");
  // node:http hands over the bytes and headers as sent, undecoded.
  const ask = (path: string) =>
    new Promise<IncomingMessage>((resolve, reject) => {
      const req = get(
        new URL(path, baseURL),
        { headers: { "Accept-Encoding": "gzip" } },
        (res) => {
          res.resume();
          resolve(res);
        },
      );
      req.on("error", reject);
    });

  const doc = await ask("/");
  expect(doc.headers["content-encoding"]).toBe("gzip");
  expect(doc.headers["cache-control"]).toBe("no-cache");
  expect(doc.headers["etag"]).toMatch(/^"[0-9a-f]+"$/);

  for (const path of ["/api/wall", "/api/titles", "/api/explore"]) {
    const res = await ask(path);
    expect(res.statusCode, path).toBe(200);
    expect(res.headers["content-encoding"], path).toBe("gzip");
  }

  const wall = await page.request.get("/api/wall");
  const id = (await wall.json()).items[0].title.id as string;
  const poster = await ask(`/api/images/poster/${id}`);
  expect(poster.statusCode).toBe(200);
  expect(poster.headers["content-type"]).toContain("image/svg+xml");
  expect(poster.headers["content-encoding"]).toBeUndefined();
  expect(poster.headers["vary"]).toBeUndefined();

  const events = await page.evaluate(async () => {
    const ctl = new AbortController();
    const res = await fetch("/api/events", { signal: ctl.signal });
    const out = {
      type: res.headers.get("content-type"),
      encoding: res.headers.get("content-encoding"),
    };
    ctl.abort();
    return out;
  });
  expect(events.type).toContain("text/event-stream");
  expect(events.encoding).toBeNull();
});

test("a warm reload takes every asset from the browser cache", async ({
  browser,
  baseURL,
}) => {
  const ctx = await browser.newContext({ baseURL });
  const page = await ctx.newPage();
  await page.goto("/#/grid");
  await expect(page.getByRole("searchbox")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("searchbox")).toBeVisible();
  const sizes = await page.evaluate(() =>
    performance
      .getEntriesByType("resource")
      .filter((e) => new URL(e.name).pathname.startsWith("/assets/"))
      .map((e) => (e as PerformanceResourceTiming).transferSize),
  );
  expect(sizes.length).toBeGreaterThan(0);
  expect(
    sizes.every((n) => n === 0),
    `transferred ${sizes}`,
  ).toBe(true);
  await ctx.close();
});
