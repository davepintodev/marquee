import type { Api } from "./client";
import type {
  DiscoverPage,
  DiscoverQuery,
  ExploreShelf,
  Health,
  LiveEvent,
  Person,
  Profiles,
  Title,
  TitleAbout,
  TitleSummary,
} from "./types";

const SECOND = 1000;
const MINUTE = 60 * SECOND;

// How long an answer is used without asking again. Titles change under the owner's eyes, so theirs is short;
// the live stream drops it sooner when the title moves.
export const FRESH = {
  profiles: 5 * MINUTE,
  explore: 5 * MINUTE,
  discover: 5 * MINUTE,
  search: 2 * MINUTE,
  title: 15 * SECOND,
  about: 10 * MINUTE,
  person: 10 * MINUTE,
  health: 5 * MINUTE,
} as const;

type Flight = {
  promise: Promise<unknown>;
  ctl: AbortController;
  waiters: number;
};

type Entry = {
  has: boolean;
  value?: unknown;
  at: number;
  flight?: Flight;
};

const aborted = () => new DOMException("The read was abandoned.", "AbortError");

export function createCache(now: () => number = Date.now) {
  const entries = new Map<string, Entry>();

  const entryOf = (key: string) => {
    let e = entries.get(key);
    if (!e) {
      e = { has: false, at: 0 };
      entries.set(key, e);
    }
    return e;
  };

  // Callers asking for the same key while a read is in flight share it; the read is abandoned only when
  // every one of them has gone.
  function get<T>(
    key: string,
    fresh: number,
    load: (signal: AbortSignal) => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    if (signal?.aborted) return Promise.reject(aborted());
    const e = entryOf(key);
    if (e.has && now() - e.at < fresh) return Promise.resolve(e.value as T);
    let flight = e.flight;
    if (!flight) {
      const ctl = new AbortController();
      const started: Flight = {
        ctl,
        waiters: 0,
        promise: load(ctl.signal).then(
          (value) => {
            if (e.flight === started) {
              e.flight = undefined;
              e.has = true;
              e.value = value;
              e.at = now();
            }
            return value;
          },
          (err: unknown) => {
            if (e.flight === started) e.flight = undefined;
            throw err;
          },
        ),
      };
      // A read nobody waits for any more must not surface as an unhandled rejection.
      started.promise.catch(() => {});
      e.flight = flight = started;
    }
    const joined = flight;
    joined.waiters++;
    return new Promise<T>((resolve, reject) => {
      const leave = () => {
        joined.waiters--;
        reject(aborted());
        if (joined.waiters === 0) {
          if (e.flight === joined) e.flight = undefined;
          joined.ctl.abort();
        }
      };
      signal?.addEventListener("abort", leave, { once: true });
      joined.promise.then(
        (v) => {
          signal?.removeEventListener("abort", leave);
          joined.waiters--;
          resolve(v as T);
        },
        (err: unknown) => {
          signal?.removeEventListener("abort", leave);
          joined.waiters--;
          reject(err);
        },
      );
    });
  }

  // Without `fresh` any value held is given, however old.
  function peek<T>(key: string, fresh?: number): T | undefined {
    const e = entries.get(key);
    if (!e?.has || (fresh !== undefined && now() - e.at >= fresh)) return;
    return e.value as T;
  }

  function set(key: string, value: unknown) {
    const e = entryOf(key);
    e.flight = undefined;
    e.has = true;
    e.value = value;
    e.at = now();
  }

  // Keeps the value for peek, so a screen can show it while it is read again, but the next get asks anew.
  function invalidate(match: string | ((key: string) => boolean)) {
    for (const [key, e] of entries)
      if (typeof match === "string" ? key === match : match(key)) {
        e.flight = undefined;
        e.at = -Infinity;
      }
  }

  // Forgets the key: nothing is left to peek, and a read in flight is not kept.
  function drop(key: string) {
    const e = entries.get(key);
    if (!e) return;
    e.flight = undefined;
    entries.delete(key);
  }

  return { get, peek, set, invalidate, drop };
}

export type Cache = ReturnType<typeof createCache>;

export const keys = {
  profiles: "profiles",
  explore: "explore",
  discover: (q: DiscoverQuery) =>
    "discover:" +
    JSON.stringify(
      Object.entries(q)
        .filter(([, v]) => v !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : 1)),
    ),
  search: (q: string) => `search:${q}`,
  title: (id: string) => `title:${id}`,
  about: (id: string) => `about:${id}`,
  person: (id: number) => `person:${id}`,
  health: "health",
};

const isList = (k: string) =>
  k === keys.explore || k.startsWith("discover:") || k.startsWith("search:");

const caches = new WeakMap<Api, Cache>();

// The same Api with its reads answered from memory while fresh, and dropped when a change or a live event
// makes them wrong. An Api that was not made here (a test's) reads through every time.
export function withCache(api: Api, now?: () => number): Api {
  const cache = createCache(now);
  const keep = (t: Title) => (cache.set(keys.title(t.id), t), t);
  const lists = () => cache.invalidate(isList);
  // One subscription for every listener, so an event drops what it makes wrong once, before any of them
  // reads again; a drop made after one listener had started a read would discard that read.
  const listeners = new Set<(e: LiveEvent) => void>();
  let upstream: (() => void) | undefined;
  const settle = (e: LiveEvent) => {
    if (e.type === "title") {
      if (e.data.badge === null) {
        cache.drop(keys.title(e.data.titleId));
        lists();
      } else cache.invalidate(keys.title(e.data.titleId));
    } else if (e.type === "downloads")
      cache.invalidate((k) => k.startsWith("title:"));
    else if (e.type === "reconnected")
      cache.invalidate((k) => k.startsWith("title:") || k === keys.health);
    [...listeners].forEach((fn) => fn(e));
  };
  const cached: Api = {
    ...api,
    explore: (signal) =>
      cache.get(keys.explore, FRESH.explore, (s) => api.explore(s), signal),
    discover: (q, signal) =>
      cache.get(
        keys.discover(q),
        FRESH.discover,
        (s) => api.discover(q, s),
        signal,
      ),
    search: (q, signal) =>
      cache.get(keys.search(q), FRESH.search, (s) => api.search(q, s), signal),
    profiles: (signal) =>
      cache.get(keys.profiles, FRESH.profiles, (s) => api.profiles(s), signal),
    title: (id, signal) =>
      cache.get(keys.title(id), FRESH.title, (s) => api.title(id, s), signal),
    about: (id, signal) =>
      cache.get(keys.about(id), FRESH.about, (s) => api.about(id, s), signal),
    person: (id, signal) =>
      cache.get(
        keys.person(id),
        FRESH.person,
        (s) => api.person(id, s),
        signal,
      ),
    health: (signal) =>
      cache.get(keys.health, FRESH.health, (s) => api.health(s), signal),

    addTitle: async (...a) => {
      const t = keep(await api.addTitle(...a));
      lists();
      return t;
    },
    removeTitle: async (id, ...a) => {
      await api.removeTitle(id, ...a);
      cache.drop(keys.title(id));
      lists();
    },
    markNotInterested: async (id, ...a) => {
      await api.markNotInterested(id, ...a);
      lists();
    },
    unmarkNotInterested: async (id, ...a) => {
      await api.unmarkNotInterested(id, ...a);
      lists();
    },
    setProfile: async (...a) => keep(await api.setProfile(...a)),
    searchNow: async (...a) => keep(await api.searchNow(...a)),
    setMonitored: async (...a) => keep(await api.setMonitored(...a)),
    rescanTitle: async (...a) => keep(await api.rescanTitle(...a)),
    markWrongFile: async (...a) => keep(await api.markWrongFile(...a)),
    setEpisodeMonitored: async (...a) =>
      keep(await api.setEpisodeMonitored(...a)),
    setSeasonMonitored: async (...a) =>
      keep(await api.setSeasonMonitored(...a)),
    searchEpisodeNow: async (...a) => keep(await api.searchEpisodeNow(...a)),
    retry: async (...a) => keep(await api.retry(...a)),
    grab: async (id, ...a) => {
      const d = await api.grab(id, ...a);
      cache.invalidate(keys.title(id));
      return d;
    },
    createProfile: async (...a) => {
      const p = await api.createProfile(...a);
      cache.invalidate(keys.profiles);
      return p;
    },
    saveProfile: async (...a) => {
      const p = await api.saveProfile(...a);
      cache.invalidate(keys.profiles);
      return p;
    },
    deleteProfile: async (...a) => {
      await api.deleteProfile(...a);
      cache.invalidate(keys.profiles);
    },
    rescanLibrary: async (...a) => {
      const r = await api.rescanLibrary(...a);
      cache.invalidate(keys.health);
      return r;
    },
    saveSettings: async (...a) => {
      const r = await api.saveSettings(...a);
      cache.invalidate(keys.health);
      return r;
    },
    events: (on) => {
      listeners.add(on);
      upstream ??= api.events(settle);
      return () => {
        if (!listeners.delete(on) || listeners.size > 0) return;
        upstream?.();
        upstream = undefined;
      };
    },
  };
  caches.set(cached, cache);
  return cached;
}

// What the cache last held, however old, so a screen opens on it while it is read again.
export function peek(api: Api) {
  const cache = caches.get(api);
  const of =
    <T>(key: string) =>
    () =>
      cache?.peek<T>(key);
  return {
    explore: of<ExploreShelf[]>(keys.explore),
    // Only while fresh: a page shown from memory is not read again.
    discover: (q: DiscoverQuery) =>
      cache?.peek<DiscoverPage>(keys.discover(q), FRESH.discover),
    search: (q: string) => cache?.peek<TitleSummary[]>(keys.search(q)),
    profiles: of<Profiles>(keys.profiles),
    title: (id: string) => cache?.peek<Title>(keys.title(id)),
    about: (id: string) => cache?.peek<TitleAbout>(keys.about(id)),
    person: (id: number) => cache?.peek<Person>(keys.person(id)),
    health: of<Health>(keys.health),
  };
}

// The next read of Health runs the checks again instead of answering from memory.
export function recheckHealth(api: Api) {
  caches.get(api)?.invalidate(keys.health);
}
