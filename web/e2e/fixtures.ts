import {
  test as base,
  expect,
  type Locator,
  type Page,
} from "@playwright/test";
import { Servers, type Server } from "./servers";

export { expect };
export type { Locator, Page };

export async function go(page: Page, hash: string) {
  // A navigation that only changes the hash keeps the old page's state.
  await page.goto("about:blank");
  await page.goto(`/${hash}`);
  if (hash.startsWith("#/title/")) {
    // Extras arriving late shift the file rows down, which can swallow a click.
    await expect(page.getByRole("main")).toBeVisible();
    await expect(
      page.locator("main [aria-busy='true'], main .ts-rates[data-wait='true']"),
    ).toHaveCount(0);
  }
}

export async function revealHistory(page: Page, entry: Locator) {
  const history = page.getByRole("region", { name: "History" });
  const more = history.getByRole("button", { name: "Show more" });
  await expect(history).toBeVisible();
  await expect
    .poll(
      async () => {
        if (await entry.isVisible()) return true;
        if (await more.isVisible()) await more.click();
        return entry.isVisible();
      },
      { timeout: 10000, intervals: [100] },
    )
    .toBe(true);
}

export async function chooseRelease(page: Page, id = "movie-1233413") {
  await go(page, `#/title/${id}`);
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { level: 1 })).toBeVisible();
  await main.getByRole("button", { name: "More actions" }).click();
  await main.getByRole("button", { name: "Choose release" }).click();
  return main;
}

type Allowed = { status: number; url: RegExp };

export async function refuse(
  page: Page,
  errors: Errors,
  url: RegExp,
  status: number,
  message: string,
  method?: string,
) {
  errors.allow(status, url);
  await page.route(url, (route) =>
    method && route.request().method() !== method
      ? route.fallback()
      : route.fulfill({ status, json: { error: message } }),
  );
}

export type Errors = {
  // A test that provokes a failing response on purpose names it here first.
  allow(status: number, url: RegExp): void;
  // A page the test opens in a context of its own is held to the same rule.
  watch(page: Page): Promise<void>;
};

export const test = base.extend<
  { errors: Errors; server: Server },
  { servers: Servers }
>({
  server: ["fake", { option: true }],
  servers: [
    // biome-ignore lint/correctness/noEmptyPattern: worker fixture takes no dependencies
    async ({}, provide, workerInfo) => {
      const servers = new Servers(workerInfo.workerIndex);
      await provide(servers);
      await servers.stop();
    },
    { scope: "worker" },
  ],
  baseURL: async ({ server, servers }, provide) => {
    await provide(await servers.url(server));
  },
  // biome-ignore lint/correctness/noEmptyPattern: fixture takes no dependencies
  errors: async ({}, provide) => {
    // The contract answers 404 for a title outside the library; the title
    // page then shows it from search instead.
    const allowed: Allowed[] = [
      { status: 404, url: /\/api\/titles\/(movie|series)-\d+$/ },
    ];
    const problems: string[] = [];
    const isAllowed = (status: number, url: string) =>
      allowed.some((a) => a.status === status && a.url.test(url));

    const watch = async (page: Page) => {
      // Nothing leaves the machine: a trailer's YouTube frame gets an empty page.
      await page.route(
        (url) =>
          url.protocol.startsWith("http") &&
          !["127.0.0.1", "localhost"].includes(url.hostname),
        (route) => route.fulfill({ status: 200, body: "" }),
      );
      page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
      page.on("console", (m) => {
        if (m.type() !== "error") return;
        const failed = /status of (\d{3})/.exec(m.text());
        if (failed && isAllowed(Number(failed[1]), m.location().url)) return;
        problems.push(`console.error: ${m.text()} (${m.location().url})`);
      });
      page.on("response", (r) => {
        if (r.status() < 400 || isAllowed(r.status(), r.url())) return;
        problems.push(`HTTP ${r.status()} ${r.request().method()} ${r.url()}`);
      });
    };

    await provide({
      allow: (status, url) => void allowed.push({ status, url }),
      watch,
    });
    expect(problems, "console errors, page errors or failed requests").toEqual(
      [],
    );
  },
  page: async ({ page, errors }, provide) => {
    await errors.watch(page);
    await provide(page);
  },
});

export async function afterPaint(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
}
