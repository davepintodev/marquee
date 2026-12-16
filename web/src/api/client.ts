import createClient from "openapi-fetch";
import type { paths } from "./schema";
import type {
  Download,
  DownloadQueue,
  DownloadsEvent,
  DiscoverPage,
  DiscoverQuery,
  ExploreShelf,
  Health,
  Person,
  HistoryEntry,
  LibraryRescan,
  LiveEvent,
  MonitorChoice,
  ProgressEvent,
  Profile,
  ProfileFailure,
  ProfileFields,
  Profiles,
  Releases,
  Setting,
  SettingFailure,
  SettingsPatch,
  SettingsSaved,
  Title,
  TitleAbout,
  TitleEvent,
  TitleSubtitles,
  TitleSummary,
  Wall,
} from "./types";

export class ApiError extends Error {
  readonly status?: number;
  constructor(
    message: string,
    statusOrOptions?: number | { status?: number; cause?: unknown },
  ) {
    const options =
      typeof statusOrOptions === "number"
        ? { status: statusOrOptions }
        : statusOrOptions;
    super(message, options);
    this.name = "ApiError";
    this.status = options?.status;
  }
}

// A save marquee refused: nothing was stored, and `failures` names each setting and why.
export class SettingsRefused extends ApiError {
  readonly failures: SettingFailure[];
  constructor(
    message: string,
    failures: SettingFailure[],
    options?: { cause?: unknown },
  ) {
    super(message, { status: 400, cause: options?.cause });
    this.name = "SettingsRefused";
    this.failures = failures;
  }
}

// A profile marquee refused: nothing was stored, and `failures` names each field and why.
export class ProfileRefused extends ApiError {
  readonly failures: ProfileFailure[];
  constructor(
    message: string,
    failures: ProfileFailure[],
    options?: { cause?: unknown },
  ) {
    super(message, { status: 400, cause: options?.cause });
    this.name = "ProfileRefused";
    this.failures = failures;
  }
}

export interface Api {
  wall(signal?: AbortSignal): Promise<Wall["items"]>;
  explore(signal?: AbortSignal): Promise<ExploreShelf[]>;
  discover(query: DiscoverQuery, signal?: AbortSignal): Promise<DiscoverPage>;
  search(q: string, signal?: AbortSignal): Promise<TitleSummary[]>;
  // Adding a title that is already in the library changes nothing and still answers with it.
  // A missing profile means the default of the title's kind.
  addTitle(
    kind: TitleSummary["kind"],
    tmdbId: number,
    choice?: { monitor?: MonitorChoice; profile?: string },
    signal?: AbortSignal,
  ): Promise<Title>;
  profiles(signal?: AbortSignal): Promise<Profiles>;
  // Both throw ProfileRefused on a 400; a name already taken answers 409.
  createProfile(
    name: string,
    fields: ProfileFields,
    signal?: AbortSignal,
  ): Promise<Profile>;
  // A profile from the config file or built in is saved as one that beats it.
  saveProfile(
    name: string,
    fields: ProfileFields,
    signal?: AbortSignal,
  ): Promise<Profile>;
  // Answers 409 for a profile a title uses, that is a default, or that is not saved.
  deleteProfile(name: string, signal?: AbortSignal): Promise<void>;
  // Null puts the title back on the default of its kind.
  setProfile(
    id: string,
    profile: string | null,
    signal?: AbortSignal,
  ): Promise<Title>;
  searchNow(id: string, signal?: AbortSignal): Promise<Title>;
  title(id: string, signal?: AbortSignal): Promise<Title>;
  // Scores, cast and similar titles: extras, so a caller treats any failure as "nothing to show".
  about(id: string, signal?: AbortSignal): Promise<TitleAbout>;
  subtitles(id: string, signal?: AbortSignal): Promise<TitleSubtitles>;
  person(id: number, signal?: AbortSignal): Promise<Person>;
  library(signal?: AbortSignal): Promise<TitleSummary[]>;
  setMonitored(
    id: string,
    monitored: boolean,
    signal?: AbortSignal,
  ): Promise<Title>;
  // Without deleteFiles the files on disk stay; with it they go too, and the call fails when they cannot be deleted.
  removeTitle(
    id: string,
    deleteFiles?: boolean,
    signal?: AbortSignal,
  ): Promise<void>;
  // Hides a title that is not in the library from Explore; the library's own titles answer with an error.
  markNotInterested(id: string, signal?: AbortSignal): Promise<void>;
  unmarkNotInterested(id: string, signal?: AbortSignal): Promise<void>;
  rescanLibrary(signal?: AbortSignal): Promise<LibraryRescan>;
  rescanTitle(id: string, signal?: AbortSignal): Promise<Title>;
  // Deletes the movie's file, or the episode's (and every episode sharing it). reSearch false leaves the choice to Interactive Search.
  markWrongFile(
    id: string,
    episodeId: string | undefined,
    reSearch: boolean,
    signal?: AbortSignal,
  ): Promise<Title>;
  setEpisodeMonitored(
    id: string,
    episodeId: string,
    monitored: boolean,
    signal?: AbortSignal,
  ): Promise<Title>;
  setSeasonMonitored(
    id: string,
    season: number,
    monitored: boolean,
    signal?: AbortSignal,
  ): Promise<Title>;
  searchEpisodeNow(
    id: string,
    episodeId: string,
    signal?: AbortSignal,
  ): Promise<Title>;
  // A series needs the episode; a movie takes none.
  releases(
    id: string,
    episode?: string,
    signal?: AbortSignal,
  ): Promise<Releases>;
  // Picking by hand overrides the blocklist. A title that is not in the library is added first.
  // A movie or episode that already has a file is only grabbed with replace.
  grab(
    id: string,
    releaseId: string,
    episode?: string,
    replace?: boolean,
    signal?: AbortSignal,
  ): Promise<Download>;
  downloads(signal?: AbortSignal): Promise<DownloadQueue>;
  // Pausing keeps the partial file; cancelling deletes it, blocklists the release and searches again. A download
  // being verified or imported can no longer be stopped and answers 409.
  pauseDownload(id: string, signal?: AbortSignal): Promise<Download>;
  resumeDownload(id: string, signal?: AbortSignal): Promise<Download>;
  cancelDownload(id: string, signal?: AbortSignal): Promise<void>;
  // The title's downloads the call changed; empty when none could be.
  pauseTitleDownloads(
    titleId: string,
    signal?: AbortSignal,
  ): Promise<Download[]>;
  resumeTitleDownloads(
    titleId: string,
    signal?: AbortSignal,
  ): Promise<Download[]>;
  cancelTitleDownloads(titleId: string, signal?: AbortSignal): Promise<void>;
  // Pause all stops every transfer and starts nothing new; Resume all leaves what was paused one by one paused.
  pauseAllDownloads(signal?: AbortSignal): Promise<DownloadQueue>;
  resumeAllDownloads(signal?: AbortSignal): Promise<DownloadQueue>;
  // One page of the feed, newest first. `next` is the cursor to pass for the page after it, absent on the last.
  history(
    page: { limit?: number; cursor?: string },
    signal?: AbortSignal,
  ): Promise<{ entries: HistoryEntry[]; next?: string }>;
  retry(historyId: string, signal?: AbortSignal): Promise<Title>;
  // Returns the function that closes the stream. Without EventSource (a test, an old browser) nothing is delivered.
  events(on: (e: LiveEvent) => void): () => void;
  health(signal?: AbortSignal): Promise<Health>;
  settings(signal?: AbortSignal): Promise<Setting[]>;
  // The patch holds only what changed: a value saves it, "" clears an optional setting, null reverts it. Throws SettingsRefused on a 400.
  saveSettings(
    patch: SettingsPatch,
    signal?: AbortSignal,
  ): Promise<SettingsSaved>;
  imageUrl(path: string): string;
}

export interface ApiOptions {
  // Empty means same origin, which is how the embedded UI runs.
  baseUrl?: string;
  fetch?: typeof fetch;
  eventSource?: (url: string) => EventSource;
  getToken?: () => string | null;
  onUnauthorized?: (sentToken: string | null) => void;
  // A request that carried a token was accepted.
  onAuthorized?: () => void;
}

function isAbort(e: unknown) {
  return e instanceof DOMException && e.name === "AbortError";
}

async function call<T>(
  run: () => Promise<{ data?: T; error?: unknown; response: Response }>,
  valid: (d: T) => boolean,
): Promise<T> {
  let res;
  try {
    res = await run();
  } catch (e) {
    if (isAbort(e)) throw e;
    throw new ApiError(
      "Can’t reach the server. Check that it is running, then try again.",
      { cause: e },
    );
  }
  if (res.error !== undefined || res.data === undefined) {
    const body = res.error as { error?: unknown } | string | undefined;
    const msg =
      typeof body === "object" && body && typeof body.error === "string"
        ? body.error
        : "";
    throw new ApiError(
      msg ||
        `The server answered with an error (${res.response.status}). Try again.`,
      res.response.status,
    );
  }
  if (!valid(res.data))
    throw new ApiError(
      "The server sent an answer this page can’t read. Reload the page.",
      res.response.status,
    );
  return res.data;
}

async function callVoid(
  run: () => Promise<{ error?: unknown; response: Response }>,
): Promise<void> {
  let res;
  try {
    res = await run();
  } catch (e) {
    if (isAbort(e)) throw e;
    throw new ApiError(
      "Can’t reach the server. Check that it is running, then try again.",
      { cause: e },
    );
  }
  if (res.error !== undefined || !res.response.ok) {
    const body = res.error as { error?: unknown } | string | undefined;
    const msg =
      typeof body === "object" && body && typeof body.error === "string"
        ? body.error
        : "";
    throw new ApiError(
      msg ||
        `The server answered with an error (${res.response.status}). Try again.`,
      res.response.status,
    );
  }
}

function parse<T>(e: Event): T | null {
  try {
    return JSON.parse((e as MessageEvent<string>).data) as T;
  } catch {
    return null;
  }
}

const isProfile = (d: Profile) =>
  typeof d.name === "string" && Array.isArray(d.qualities);

function refusals(res: { response: Response; error?: unknown }) {
  return res.response.status === 400
    ? ((res.error as { failures?: ProfileFailure[] })?.failures ?? [])
    : [];
}

async function refusable<T>(run: (failures: ProfileFailure[]) => Promise<T>) {
  const failures: ProfileFailure[] = [];
  try {
    return await run(failures);
  } catch (e) {
    if (e instanceof ApiError && e.status === 400)
      throw new ProfileRefused(e.message, failures, { cause: e });
    throw e;
  }
}

const isTitle = (d: Title) => typeof d.id === "string";
const isDownload = (d: Download) => typeof d.id === "string";
const isChanged = (d: { downloads: Download[] }) => Array.isArray(d.downloads);
const isQueue = (d: DownloadQueue) =>
  Array.isArray(d.downloads) && typeof d.paused === "boolean";
const isCount = (
  c: { monitored?: unknown; onDisk?: unknown; total?: unknown } | undefined,
) =>
  typeof c?.monitored === "number" &&
  typeof c.onDisk === "number" &&
  typeof c.total === "number";

export function createApi({
  baseUrl = "",
  fetch: f,
  eventSource,
  getToken,
  onUnauthorized,
  onAuthorized,
}: ApiOptions): Api {
  const base = baseUrl.replace(/\/+$/, "");
  const client = createClient<paths>({
    baseUrl: base,
    ...(f ? { fetch: f } : {}),
  });

  // Every screen and the wall listen to the one stream, which lives while any of them does.
  const make =
    eventSource ??
    (typeof EventSource === "undefined"
      ? undefined
      : (url: string) => new EventSource(url));
  const listeners = new Set<(e: LiveEvent) => void>();
  let shared: EventSource | undefined;
  // With a token the stream waits until a request carrying it has been answered: that answer sets the
  // session cookie, and an EventSource refused with a 401 never retries.
  let unlocked = false;
  const mayOpen = () => unlocked || !getToken?.();
  const tell = (e: LiveEvent) => [...listeners].forEach((fn) => fn(e));
  function open(): EventSource {
    const es = make!(base + "/api/events");
    let opened = false;
    es.addEventListener("open", () => {
      if (opened) tell({ type: "reconnected" });
      opened = true;
    });
    es.addEventListener("progress", (e) => {
      const data = parse<ProgressEvent>(e);
      if (data) tell({ type: "progress", data });
    });
    es.addEventListener("title", (e) => {
      const data = parse<TitleEvent>(e);
      if (data) tell({ type: "title", data });
    });
    es.addEventListener("downloads", (e) => {
      const data = parse<DownloadsEvent>(e);
      if (data) tell({ type: "downloads", data });
    });
    return es;
  }
  client.use({
    onRequest({ request }) {
      const token = getToken?.();
      if (token) request.headers.set("Authorization", `Bearer ${token}`);
      return request;
    },
    onResponse({ request, response }) {
      const sent =
        request.headers.get("Authorization")?.replace(/^Bearer /, "") ?? null;
      if (response.ok && sent !== null && sent === (getToken?.() ?? null)) {
        unlocked = true;
        onAuthorized?.();
        if (listeners.size > 0) shared ??= open();
      }
      if (response.status === 401) {
        // An answer to a token no longer held says nothing about the session of the new one.
        if (sent === (getToken?.() ?? null)) {
          unlocked = false;
          shared?.close();
          shared = undefined;
        }
        onUnauthorized?.(sent);
      }
    },
  });
  return {
    async wall(signal) {
      const data = await call(
        () => client.GET("/api/wall", { signal }),
        (d) => Array.isArray(d.items),
      );
      return data.items;
    },
    async explore(signal) {
      const data = await call(
        () => client.GET("/api/explore", { signal }),
        (d) => Array.isArray(d.shelves),
      );
      return data.shelves;
    },
    discover(query, signal) {
      return call(
        () => client.GET("/api/discover", { params: { query }, signal }),
        (d) => Array.isArray(d.results),
      );
    },
    async search(q, signal) {
      const data = await call(
        () => client.GET("/api/search", { params: { query: { q } }, signal }),
        (d) => Array.isArray(d.results),
      );
      return data.results;
    },
    addTitle(kind, tmdbId, { monitor, profile } = {}, signal) {
      return call(
        () =>
          client.POST("/api/titles", {
            body: { kind, tmdbId, monitor, profile },
            signal,
          }),
        (d) => typeof d.id === "string",
      );
    },
    profiles(signal) {
      return call(
        () => client.GET("/api/profiles", { signal }),
        (d) =>
          Array.isArray(d.profiles) &&
          typeof d.defaultMovieProfile === "string" &&
          typeof d.defaultSeriesProfile === "string",
      );
    },
    createProfile(name, fields, signal) {
      return refusable((failures) =>
        call(async () => {
          const res = await client.POST("/api/profiles", {
            body: { name, ...fields },
            signal,
          });
          failures.push(...refusals(res));
          return res;
        }, isProfile),
      );
    },
    saveProfile(name, fields, signal) {
      return refusable((failures) =>
        call(async () => {
          const res = await client.PUT("/api/profiles/{name}", {
            params: { path: { name } },
            body: fields,
            signal,
          });
          failures.push(...refusals(res));
          return res;
        }, isProfile),
      );
    },
    deleteProfile(name, signal) {
      return callVoid(() =>
        client.DELETE("/api/profiles/{name}", {
          params: { path: { name } },
          signal,
        }),
      );
    },
    setProfile(id, profile, signal) {
      return call(
        () =>
          client.PATCH("/api/titles/{id}", {
            params: { path: { id } },
            body: { profile },
            signal,
          }),
        isTitle,
      );
    },
    searchNow(id, signal) {
      return call(
        () =>
          client.POST("/api/titles/{id}/search", {
            params: { path: { id } },
            signal,
          }),
        (d) => typeof d.id === "string",
      );
    },
    title(id, signal) {
      return call(
        () =>
          client.GET("/api/titles/{id}", { params: { path: { id } }, signal }),
        isTitle,
      );
    },
    about(id, signal) {
      return call(
        () =>
          client.GET("/api/titles/{id}/about", {
            params: { path: { id } },
            signal,
          }),
        (d) => Array.isArray(d.cast) && Array.isArray(d.ratings),
      );
    },
    person(id, signal) {
      return call(
        () =>
          client.GET("/api/people/{personId}", {
            params: { path: { personId: id } },
            signal,
          }),
        (d) => typeof d.name === "string" && Array.isArray(d.credits),
      );
    },
    subtitles(id, signal) {
      return call(
        () =>
          client.GET("/api/titles/{id}/subtitles", {
            params: { path: { id } },
            signal,
          }),
        (d) => Array.isArray(d.files),
      );
    },
    async library(signal) {
      const data = await call(
        () => client.GET("/api/titles", { signal }),
        (d) => Array.isArray(d.titles),
      );
      return data.titles;
    },
    setMonitored(id, monitored, signal) {
      return call(
        () =>
          client.PATCH("/api/titles/{id}", {
            params: { path: { id } },
            body: { monitored },
            signal,
          }),
        isTitle,
      );
    },
    removeTitle(id, deleteFiles, signal) {
      return callVoid(() =>
        client.DELETE("/api/titles/{id}", {
          params: {
            path: { id },
            ...(deleteFiles ? { query: { deleteFiles } } : {}),
          },
          signal,
        }),
      );
    },
    markNotInterested(id, signal) {
      return callVoid(() =>
        client.PUT("/api/titles/{id}/not-interested", {
          params: { path: { id } },
          signal,
        }),
      );
    },
    unmarkNotInterested(id, signal) {
      return callVoid(() =>
        client.DELETE("/api/titles/{id}/not-interested", {
          params: { path: { id } },
          signal,
        }),
      );
    },
    rescanLibrary(signal) {
      return call(
        () => client.POST("/api/library/rescan", { signal }),
        (d) => typeof d.titlesScanned === "number",
      );
    },
    rescanTitle(id, signal) {
      return call(
        () =>
          client.POST("/api/titles/{id}/rescan", {
            params: { path: { id } },
            signal,
          }),
        isTitle,
      );
    },
    markWrongFile(id, episodeId, reSearch, signal) {
      return call(
        () =>
          episodeId
            ? client.POST("/api/titles/{id}/episodes/{episodeId}/wrong-file", {
                params: { path: { id, episodeId } },
                body: { reSearch },
                signal,
              })
            : client.POST("/api/titles/{id}/wrong-file", {
                params: { path: { id } },
                body: { reSearch },
                signal,
              }),
        isTitle,
      );
    },
    setEpisodeMonitored(id, episodeId, monitored, signal) {
      return call(
        () =>
          client.PATCH("/api/titles/{id}/episodes/{episodeId}", {
            params: { path: { id, episodeId } },
            body: { monitored },
            signal,
          }),
        isTitle,
      );
    },
    setSeasonMonitored(id, season, monitored, signal) {
      return call(
        () =>
          client.PUT("/api/titles/{id}/seasons/{number}", {
            params: { path: { id, number: season } },
            body: { monitored },
            signal,
          }),
        isTitle,
      );
    },
    searchEpisodeNow(id, episodeId, signal) {
      return call(
        () =>
          client.POST("/api/titles/{id}/episodes/{episodeId}/search", {
            params: { path: { id, episodeId } },
            signal,
          }),
        isTitle,
      );
    },
    releases(id, episode, signal) {
      return call(
        () =>
          client.GET("/api/titles/{id}/releases", {
            params: { path: { id }, query: episode ? { episode } : {} },
            signal,
          }),
        (d) => Array.isArray(d.candidates) && Array.isArray(d.dropped),
      );
    },
    grab(id, releaseId, episode, replace, signal) {
      return call(
        () =>
          client.POST("/api/titles/{id}/releases/{releaseId}/grab", {
            params: { path: { id, releaseId } },
            ...(episode || replace
              ? {
                  body: {
                    ...(episode ? { episode } : {}),
                    ...(replace ? { replace } : {}),
                  },
                }
              : {}),
            signal,
          }),
        (d) => typeof d.id === "string",
      );
    },
    downloads(signal) {
      return call(() => client.GET("/api/downloads", { signal }), isQueue);
    },
    pauseDownload(id, signal) {
      return call(
        () =>
          client.POST("/api/downloads/{downloadId}/pause", {
            params: { path: { downloadId: id } },
            signal,
          }),
        isDownload,
      );
    },
    resumeDownload(id, signal) {
      return call(
        () =>
          client.POST("/api/downloads/{downloadId}/resume", {
            params: { path: { downloadId: id } },
            signal,
          }),
        isDownload,
      );
    },
    cancelDownload(id, signal) {
      return callVoid(() =>
        client.POST("/api/downloads/{downloadId}/cancel", {
          params: { path: { downloadId: id } },
          signal,
        }),
      );
    },
    async pauseTitleDownloads(titleId, signal) {
      const data = await call(
        () =>
          client.POST("/api/titles/{id}/downloads/pause", {
            params: { path: { id: titleId } },
            signal,
          }),
        isChanged,
      );
      return data.downloads;
    },
    async resumeTitleDownloads(titleId, signal) {
      const data = await call(
        () =>
          client.POST("/api/titles/{id}/downloads/resume", {
            params: { path: { id: titleId } },
            signal,
          }),
        isChanged,
      );
      return data.downloads;
    },
    cancelTitleDownloads(titleId, signal) {
      return callVoid(() =>
        client.POST("/api/titles/{id}/downloads/cancel", {
          params: { path: { id: titleId } },
          signal,
        }),
      );
    },
    pauseAllDownloads(signal) {
      return call(
        () => client.POST("/api/downloads/pause", { signal }),
        isQueue,
      );
    },
    resumeAllDownloads(signal) {
      return call(
        () => client.POST("/api/downloads/resume", { signal }),
        isQueue,
      );
    },
    async history({ limit, cursor }, signal) {
      const query = {
        ...(limit ? { limit } : {}),
        ...(cursor ? { cursor } : {}),
      };
      const data = await call(
        () => client.GET("/api/history", { params: { query }, signal }),
        (d) => Array.isArray(d.history),
      );
      return { entries: data.history, next: data.nextCursor };
    },
    retry(historyId, signal) {
      return call(
        () =>
          client.POST("/api/history/{historyId}/retry", {
            params: { path: { historyId } },
            signal,
          }),
        isTitle,
      );
    },
    events(on) {
      if (!make) return () => {};
      listeners.add(on);
      if (mayOpen()) shared ??= open();
      return () => {
        if (!listeners.delete(on) || listeners.size > 0) return;
        shared?.close();
        shared = undefined;
      };
    },
    health(signal) {
      return call(
        () => client.GET("/api/health", { signal }),
        (d) =>
          Array.isArray(d.checks) &&
          Array.isArray(d.libraryProblems) &&
          isCount(d.libraryTotals?.movies) &&
          isCount(d.libraryTotals?.episodes),
      );
    },
    async settings(signal) {
      const data = await call(
        () => client.GET("/api/settings", { signal }),
        (d) => Array.isArray(d.settings),
      );
      return data.settings;
    },
    async saveSettings(patch, signal) {
      let failures: SettingFailure[] = [];
      try {
        return await call(
          async () => {
            const res = await client.PATCH("/api/settings", {
              body: patch,
              signal,
            });
            if (res.response.status === 400)
              failures =
                (res.error as { failures?: SettingFailure[] })?.failures ?? [];
            return res;
          },
          (d) => Array.isArray(d.settings) && Array.isArray(d.checks),
        );
      } catch (e) {
        if (e instanceof ApiError && e.status === 400)
          throw new SettingsRefused(e.message, failures, { cause: e });
        throw e;
      }
    },
    imageUrl: (path) => base + path,
  };
}
