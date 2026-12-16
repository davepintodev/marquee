import { afterPaint, type Page } from "./fixtures";

type Held = Window & { __emit: (type: string, data: unknown) => void };

// Puts the page's live stream in the test's hands: the fake service's own ticks never reach it, and
// `emit` sends exactly the event a test needs, when it needs it.
export async function holdStream(page: Page) {
  await page.addInitScript(() => {
    const open: EventTarget[] = [];
    class HeldStream extends EventTarget {
      readonly url: string;
      readyState = 1;
      constructor(url: string) {
        super();
        this.url = url;
        open.push(this);
        setTimeout(() => this.dispatchEvent(new Event("open")));
      }
      close() {
        this.readyState = 2;
        open.splice(open.indexOf(this), 1);
      }
    }
    Object.assign(window, {
      EventSource: HeldStream,
      __emit: (type: string, data: unknown) =>
        open.forEach((s) =>
          s.dispatchEvent(
            new MessageEvent(type, { data: JSON.stringify(data) }),
          ),
        ),
    });
  });
  return (type: "progress" | "title" | "downloads", data: unknown) =>
    page.evaluate(([t, d]) => (window as unknown as Held).__emit(t, d), [
      type,
      data,
    ] as const);
}

// Counts the API reads the page makes, by path, from the moment it is called or last reset.
export function countReads(page: Page) {
  let seen: string[] = [];
  page.on("request", (r) => {
    const url = new URL(r.url());
    if (r.method() === "GET" && url.pathname.startsWith("/api/"))
      seen.push(url.pathname);
  });
  return {
    of: (path: string | RegExp) =>
      seen.filter((p) => (typeof path === "string" ? p === path : path.test(p)))
        .length,
    reset: () => {
      seen = [];
    },
  };
}

// Returns once every request the page made before it has been reported: the page paints, then sends one
// of its own, and requests arrive in the order they were sent. A read the app would make for what the
// test just did is therefore already counted, which a fixed wait only hoped for.
export async function settled(page: Page) {
  await afterPaint(page);
  const seen = page.waitForRequest((r) => r.url().includes("settled=1"));
  await page.evaluate(() => fetch("/api/wall?settled=1").then(() => {}));
  await seen;
}
