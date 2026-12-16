import { expect, test } from "vitest";
import type { Api } from "./client";
import { createCache, peek, withCache } from "./cache";
import type { LiveEvent, Title } from "./types";

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function clock() {
  let t = 0;
  return { now: () => t, pass: (ms: number) => (t += ms) };
}

test("callers asking for one key while it is read share the read", async () => {
  const cache = createCache();
  const d = deferred<string>();
  let reads = 0;
  const load = () => (reads++, d.promise);
  const a = cache.get("k", 1000, load);
  const b = cache.get("k", 1000, load);
  d.resolve("v");
  expect(await Promise.all([a, b])).toEqual(["v", "v"]);
  expect(reads).toBe(1);
});

test("a fresh answer is reused, a stale one is read again but still peeked meanwhile", async () => {
  const c = clock();
  const cache = createCache(c.now);
  let reads = 0;
  const load = async () => `v${++reads}`;
  expect(await cache.get("k", 1000, load)).toBe("v1");
  c.pass(999);
  expect(await cache.get("k", 1000, load)).toBe("v1");
  c.pass(1);
  const again = cache.get("k", 1000, load);
  expect(cache.peek("k")).toBe("v1");
  expect(await again).toBe("v2");
  expect(reads).toBe(2);
});

test("a failed read is not kept", async () => {
  const cache = createCache();
  let reads = 0;
  const load = async () => {
    if (++reads === 1) throw new Error("down");
    return "v";
  };
  await expect(cache.get("k", 1000, load)).rejects.toThrow("down");
  expect(cache.peek("k")).toBeUndefined();
  expect(await cache.get("k", 1000, load)).toBe("v");
});

test("one caller leaving does not abort the read the other waits for; the last one leaving does", async () => {
  const cache = createCache();
  const d = deferred<string>();
  let signal!: AbortSignal;
  const load = (s: AbortSignal) => {
    signal = s;
    return d.promise;
  };
  const first = new AbortController();
  const second = new AbortController();
  const a = cache.get("k", 1000, load, first.signal);
  const b = cache.get("k", 1000, load, second.signal);
  first.abort();
  await expect(a).rejects.toMatchObject({ name: "AbortError" });
  expect(signal.aborted).toBe(false);
  d.resolve("v");
  expect(await b).toBe("v");

  const e = deferred<string>();
  const only = new AbortController();
  cache.invalidate("k");
  const c = cache.get(
    "k",
    1000,
    (s) => {
      signal = s;
      return e.promise;
    },
    only.signal,
  );
  only.abort();
  await expect(c).rejects.toMatchObject({ name: "AbortError" });
  expect(signal.aborted).toBe(true);
});

test("an answer read before an invalidation is not kept as fresh", async () => {
  const cache = createCache();
  const d = deferred<string>();
  let reads = 0;
  const first = cache.get("k", 1000, () => (reads++, d.promise));
  cache.invalidate("k");
  d.resolve("old");
  expect(await first).toBe("old");
  expect(await cache.get("k", 1000, async () => (reads++, "new"))).toBe("new");
  expect(reads).toBe(2);
});

test("invalidate by predicate keeps the value for peek and reads again on get", async () => {
  const cache = createCache();
  cache.set("title:a", 1);
  cache.set("title:b", 2);
  cache.set("explore", 3);
  cache.invalidate((k) => k.startsWith("title:"));
  expect(cache.peek("title:a")).toBe(1);
  expect(await cache.get("title:a", 1000, async () => 10)).toBe(10);
  expect(await cache.get("explore", 1000, async () => 30)).toBe(3);
});

function fakeApi() {
  const upstream = new Set<(e: LiveEvent) => void>();
  let reads = 0;
  const api = {
    events: (on: (e: LiveEvent) => void) => {
      upstream.add(on);
      return () => upstream.delete(on);
    },
    title: async (id: string) => ({ id, read: ++reads }) as unknown as Title,
    removeTitle: async () => {},
  } as unknown as Api;
  return {
    api,
    upstream,
    emit: (e: LiveEvent) => [...upstream].forEach((fn) => fn(e)),
    reads: () => reads,
  };
}

test("a live event drops a title once, before any listener reads it again", async () => {
  const f = fakeApi();
  const cached = withCache(f.api);
  await cached.title("t1");
  let first: Promise<Title> | undefined;
  let second: Promise<Title> | undefined;
  cached.events(() => (first = cached.title("t1")));
  cached.events(() => (second = cached.title("t1")));
  expect(f.upstream.size).toBe(1);
  f.emit({
    type: "title",
    data: { titleId: "t1", badge: { state: "wanted", label: "Wanted" } },
  });
  await Promise.all([first, second]);
  expect(f.reads()).toBe(2);
  expect(peek(cached).title("t1")).toMatchObject({ read: 2 });
  await cached.title("t1");
  expect(f.reads()).toBe(2);
});

test("the upstream stream closes with the last listener", () => {
  const f = fakeApi();
  const cached = withCache(f.api);
  const a = cached.events(() => {});
  const b = cached.events(() => {});
  a();
  expect(f.upstream.size).toBe(1);
  b();
  expect(f.upstream.size).toBe(0);
});

test("a removed title leaves nothing to peek, by removal or by a live event saying it left", async () => {
  const f = fakeApi();
  const cached = withCache(f.api);
  await cached.title("t1");
  await cached.removeTitle("t1");
  expect(peek(cached).title("t1")).toBeUndefined();
  await cached.title("t2");
  cached.events(() => {});
  f.emit({ type: "title", data: { titleId: "t2", badge: null } });
  expect(peek(cached).title("t2")).toBeUndefined();
});
