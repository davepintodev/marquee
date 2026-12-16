import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Api } from "./api/client";
import { peek } from "./api/cache";
import type {
  Badge,
  CastMember,
  LiveEvent,
  Title,
  TitleSummary,
  Wall,
} from "./api/types";
import "./screenStyles";
import { ExploreControls } from "./ExploreControls";
import type { DiscoverFilters } from "./discover";
import { Front } from "./Front";
import { Library } from "./Library";
import { EmptyState, ErrorState } from "./State";
import { countOf, Results, ResultsSkeleton } from "./Results";
import { pageTitle } from "./pageTitle";
import {
  goHome,
  hrefOf,
  leaveExplore,
  leaveTitle,
  leaveTo,
  parseRoute,
  pushTo,
  replaceWith,
  useRoute,
} from "./route";
import { keepSequence, neighboursOf, scopeOf, sequenceOf } from "./sequence";
import { Toaster, type ToastMsg, type ToastRaise } from "./Toast";
import { useLive } from "./useLive";
import { sameIds, withBadge } from "./liveBadges";
import { useViewport } from "./useViewport";
import { QMark, Wordmark } from "./Wordmark";
import { IconDownloads, IconHealth, IconSettings } from "./icons";
import { NavLink } from "./NavLink";
import { useDownloading } from "./useDownloading";
import { KINDS, useStored } from "./useStored";
import { Tip } from "./Tip";
import { failed } from "./failure";

// Screens that open over the app load on first use, so the entry chunk holds
// only the front, the library and the search. Nothing shows while a chunk
// loads: the app underneath stays as it was, and the screen's own entrance
// plays when it arrives.
const Activity = lazy(() =>
  import("./Activity").then((m) => ({ default: m.Activity })),
);
const Explore = lazy(() =>
  import("./Explore").then((m) => ({ default: m.Explore })),
);
const Health = lazy(() =>
  import("./Health").then((m) => ({ default: m.Health })),
);
const PersonScreen = lazy(() =>
  import("./PersonScreen").then((m) => ({ default: m.PersonScreen })),
);
const Settings = lazy(() =>
  import("./Settings").then((m) => ({ default: m.Settings })),
);
const TitleScreen = lazy(() =>
  import("./TitleScreen").then((m) => ({ default: m.TitleScreen })),
);

// Waiting this long after the last keystroke keeps one TMDB search per
// pause instead of one per letter.
const TYPING_PAUSE_MS = 200;

type Load<T> =
  | { status: "loading" }
  | { status: "ok"; data: T }
  | { status: "error"; message: string };

function messageOf(e: unknown) {
  return failed(
    e,
    "Couldn’t reach the server. Check that it is running, then try again.",
  );
}

function isAbort(e: unknown) {
  return e instanceof DOMException && e.name === "AbortError";
}

// keys off: the screen is over the app, so the keyboard is not its to act on.
export function App({
  api,
  keys = true,
  onForget,
}: {
  api: Api;
  keys?: boolean;
  onForget?: () => void;
}) {
  const [query, setQuery] = useState("");
  const [wall, setWall] = useState<Load<Wall["items"]>>({ status: "loading" });
  const [wallTry, setWallTry] = useState(0);
  // Set by a rescan: the wall it fetches next is newer than the edits and events held in `changed` and `live`.
  const wallIsNewer = useRef(false);
  const [searchTry, setSearchTry] = useState(0);
  const [answer, setAnswer] = useState<{
    query: string;
    load: Load<TitleSummary[]>;
  }>({ query: "", load: { status: "loading" } });
  // The title the owner last clicked: the title screen opens on it and uses it when the service does not know the title yet.
  const [selected, setSelected] = useState<TitleSummary | null>(null);
  const openTitle = useCallback(
    (t: TitleSummary, list?: TitleSummary[], scope?: string) => {
      setSelected(t);
      pushTo(
        { name: "title", id: t.id },
        "page",
        list && { sequence: keepSequence(list, scope) },
      );
    },
    [],
  );
  const [selectedPerson, setSelectedPerson] = useState<CastMember | null>(null);
  const openPerson = useCallback((p: CastMember) => {
    setSelectedPerson(p);
    pushTo({ name: "person", id: p.personId }, "page");
  }, []);
  // Stepping replaces the entry, so Back leaves for the list the title was opened from, not for the title before.
  const stepTitle = useCallback((t: TitleSummary) => {
    setSelected(t);
    replaceWith({ name: "title", id: t.id });
  }, []);
  // Titles changed from the title screen: the wall and results lists were fetched before.
  const [changed, setChanged] = useState<Record<string, TitleSummary>>({});
  // Badges the event stream has reported since the lists were fetched; null means the title left the library.
  const [live, setLive] = useState<Record<string, Badge | null>>({});
  const [toast, setToast] = useState<ToastMsg | null>(null);
  const bar = useRef<HTMLInputElement>(null);
  const gridScreen = useRef<HTMLDivElement>(null);
  const frontMain = useRef<HTMLDivElement>(null);
  const gridMain = useRef<HTMLDivElement>(null);
  const touch =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(pointer: coarse)").matches;
  const route = useRoute();
  const { width, height } = useViewport();
  const atFront = route.name === "wall";
  // Each screen fetches its art once it has shown; until then the one covering it would pay for posters nobody sees.
  const [wallSeen, setWallSeen] = useState(atFront);
  if (atFront && !wallSeen) setWallSeen(true);
  const [gridSeen, setGridSeen] = useState(!atFront);
  if (!atFront && !gridSeen) setGridSeen(true);
  // The screen under the title and pages that open over it: they leave it as it was, and the front keeps it for the way back.
  const [base, setBase] = useState<"grid" | "explore">(
    route.name === "explore" ? "explore" : "grid",
  );
  if (
    (route.name === "grid" || route.name === "explore") &&
    route.name !== base
  )
    setBase(route.name);
  // Explore's view stays as it was under a title opened from it, and the switch's Explore half comes back to it.
  const [exploreView, setExploreView] = useState<DiscoverFilters | undefined>(
    route.name === "explore" ? route.discover : undefined,
  );
  if (route.name === "explore" && route.discover !== exploreView)
    setExploreView(route.discover);
  const onPage =
    route.name === "activity" ||
    route.name === "health" ||
    route.name === "settings" ||
    route.name === "title" ||
    route.name === "person";
  // Remembered until the wall shows again, so the header's delayed fade-in only plays on the wall's hand-off.
  const [afterPage, setAfterPage] = useState(false);
  if (onPage && !afterPage) setAfterPage(true);
  if (atFront && afterPage) setAfterPage(false);
  const listName =
    route.name === "explore"
      ? route.discover
        ? "Discover"
        : "Explore"
      : "Library";
  // A page over the app names the tab itself.
  useEffect(() => {
    if (!onPage) document.title = pageTitle(atFront ? undefined : listName);
  }, [onPage, atFront, listName]);
  const skip = (e: React.MouseEvent) => {
    e.preventDefault();
    (atFront ? frontMain : gridMain).current?.focus();
  };
  // Failure here is quiet by design: the Health link shows no dot when Health cannot be read.
  const [attention, setAttention] = useState(false);
  const { count: downloading, titles: movingTitles } = useDownloading(
    api,
    !onPage && !atFront,
  );
  const [shelfKind, setShelfKind] = useStored("marquee.explore.kind", KINDS);
  const enter = useCallback(
    (seed = "") => {
      setQuery(seed);
      pushTo({ name: base }, "grid");
    },
    [base],
  );
  const leave = useCallback(() => leaveTo({ name: "wall" }, "grid"), []);
  // A rescan can adopt titles the wall has not seen; refetching in place keeps the posters on screen meanwhile.
  const refreshWall = useCallback(() => {
    wallIsNewer.current = true;
    setWallTry((n) => n + 1);
  }, []);
  const retryWall = useCallback(() => {
    setWall({ status: "loading" });
    setWallTry((n) => n + 1);
  }, []);
  const closePage = useCallback(
    () =>
      parseRoute(window.location.hash).name === "title"
        ? leaveTitle()
        : leaveTo({ name: "grid" }, "page"),
    [],
  );
  const openPage =
    (name: "activity" | "health" | "settings") => (e: React.MouseEvent) => {
      e.preventDefault();
      pushTo({ name }, "page");
    };
  const openExplore = useCallback(() => {
    if (parseRoute(window.location.hash).name !== "explore")
      pushTo({ name: "explore", discover: exploreView }, "grid");
  }, [exploreView]);
  // Switching view or filters replaces the entry, so Back leaves Explore instead of undoing filters one by one.
  const viewExplore = useCallback(
    (discover: DiscoverFilters | undefined) =>
      replaceWith({ name: "explore", discover }),
    [],
  );

  const home = (e: React.MouseEvent) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)
      return;
    e.preventDefault();
    setQuery("");
    goHome();
  };

  const q = atFront ? "" : query.trim();
  const searching = q !== "";

  useEffect(() => {
    const ctl = new AbortController();
    const dropStale = wallIsNewer.current;
    wallIsNewer.current = false;
    api.wall(ctl.signal).then(
      (items) => {
        if (ctl.signal.aborted) return;
        if (dropStale) {
          const ids = new Set(items.map((i) => i.title.id));
          const rest = <T,>(o: Record<string, T>) =>
            Object.fromEntries(
              Object.entries(o).filter(([id]) => !ids.has(id)),
            );
          setChanged(rest);
          setLive(rest);
        }
        setWall({ status: "ok", data: items });
      },
      (e) =>
        !ctl.signal.aborted &&
        !isAbort(e) &&
        setWall({ status: "error", message: messageOf(e) }),
    );
    return () => ctl.abort();
  }, [api, wallTry]);

  useEffect(() => {
    if (onPage || atFront) return;
    const ctl = new AbortController();
    api.health(ctl.signal).then(
      (h) => {
        if (ctl.signal.aborted) return;
        setAttention(h.checks.some((c) => c.status === "error"));
      },
      () => !ctl.signal.aborted && setAttention(false),
    );
    return () => ctl.abort();
  }, [api, onPage, atFront]);

  useEffect(() => {
    if (!q) return;
    const ctl = new AbortController();
    const timer = setTimeout(() => {
      api.search(q, ctl.signal).then(
        (found) =>
          !ctl.signal.aborted &&
          setAnswer({ query: q, load: { status: "ok", data: found } }),
        (e) =>
          !ctl.signal.aborted &&
          !isAbort(e) &&
          setAnswer({
            query: q,
            load: { status: "error", message: messageOf(e) },
          }),
      );
    }, TYPING_PAUSE_MS);
    return () => {
      clearTimeout(timer);
      ctl.abort();
    };
  }, [api, q, searchTry]);

  const clear = useCallback(() => {
    setQuery("");
    bar.current?.focus();
  }, []);
  // A tap outside the panel must not raise the on-screen keyboard.
  const dismiss = useCallback(() => {
    setQuery("");
    if (!touch) bar.current?.focus();
  }, [touch]);

  useEffect(() => {
    if (!keys) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (onPage) closePage();
      else if (atFront) return;
      else if (searching) clear();
      else leave();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [keys, clear, onPage, atFront, searching, closePage, leave]);

  useEffect(() => {
    if (!keys || !atFront || onPage) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target;
      const onControl =
        t instanceof HTMLElement &&
        /^(BUTTON|A|INPUT|TEXTAREA|SELECT)$/.test(t.tagName);
      if (onControl && (e.key === "Enter" || e.key === " ")) return;
      if (e.key !== "Enter" && e.key.length !== 1) return;
      e.preventDefault();
      enter(
        e.key === "Enter" || e.key.trim() === "" || e.key === "/" ? "" : e.key,
      );
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [keys, atFront, onPage, enter]);

  // A control left focused in the grid would swallow the keys that walk in from the wall.
  useEffect(() => {
    if (atFront && gridScreen.current?.contains(document.activeElement))
      (document.activeElement as HTMLElement).blur();
  }, [atFront]);

  // The search field takes focus as soon as the grid is showing, so letters typed right after the first
  // one (which opened it) land in the field.
  useEffect(() => {
    if (atFront || touch || onPage) return;
    bar.current?.focus();
  }, [atFront, onPage, touch]);

  // Focus returns to the opener when it can take it, but a poster on the wall cannot (the wall is inert in the grid),
  // so a title's page closing hands it to the same title's tile, when the grid shows one.
  // Read while the title is open: by the time it closes, the history entry is the list's.
  const openedFrom = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (route.name === "title")
      openedFrom.current = scopeOf(window.history.state);
  }, [route]);
  const pageOf = useRef("");
  const onTitle = route.name === "title" ? route.id : "";
  const onPerson = route.name === "person" ? route.id : 0;
  useEffect(() => {
    const left = pageOf.current;
    pageOf.current = onTitle;
    if (!left || onTitle || atFront) return;
    if (onPerson) {
      // Only a title opened from this filmography hands its poster focus; a cast member opened from the title starts at the top.
      if (openedFrom.current !== `person-${onPerson}`) return;
      const tile = document.querySelector<HTMLElement>(
        `.ps [data-tid="${CSS.escape(left)}"]`,
      );
      tile?.focus({ preventScroll: true });
      tile?.scrollIntoView?.({ block: "center" });
      return;
    }
    // The page hands focus back to its opener; that tile stays when it is the title last shown, but after stepping the last shown one takes it, scrolled into view.
    if (document.activeElement?.getAttribute("data-tid") === left) return;
    const shown = ":is(.stage, .search-panel):not([inert])";
    const tid = `[data-tid="${CSS.escape(left)}"]`;
    const scope = openedFrom.current;
    (
      (scope &&
        gridScreen.current?.querySelector<HTMLElement>(
          `${shown} [data-list="${CSS.escape(scope)}"] ${tid}`,
        )) ||
      gridScreen.current?.querySelector<HTMLElement>(`${shown} ${tid}`)
    )?.focus();
  }, [onTitle, atFront, onPerson]);

  // The wall is the library first, so a title that joins it is fetched for once the wall is up.
  const wallIds = useRef<Set<string> | null>(null);
  const asked = useRef(new Set<string>());
  useEffect(() => {
    wallIds.current =
      wall.status === "ok" ? new Set(wall.data.map((i) => i.title.id)) : null;
    if (wall.status === "ok") asked.current.clear();
  }, [wall]);
  const joinWall = useCallback((id: string) => {
    if (!wallIds.current || wallIds.current.has(id) || asked.current.has(id))
      return;
    asked.current.add(id);
    setWallTry((n) => n + 1);
  }, []);

  useLive(api, (e: LiveEvent) => {
    if (e.type === "reconnected") {
      // Events in between were lost, so what the lists show is no longer known.
      setLive({});
      setWallTry((n) => n + 1);
      return;
    }
    if (e.type === "downloads") return;
    const id = e.data.titleId;
    if (e.type === "title" && e.data.badge) joinWall(id);
    const badge: Badge | null =
      e.type === "title"
        ? e.data.badge
        : e.data.state === "caching"
          ? {
              state: "caching",
              label: `Fetching on TorBox ${e.data.percent}%`,
              percent: e.data.percent,
            }
          : {
              state: "downloading",
              label: `Downloading ${e.data.percent}%`,
              percent: e.data.percent,
            };
    setLive((l) =>
      l[id] === null && e.type === "progress" ? l : withBadge(l, id, badge),
    );
  });

  const current = useCallback(
    (t: TitleSummary) => {
      const base = changed[t.id] ?? t;
      if (!(t.id in live)) return base;
      const badge = live[t.id];
      return badge
        ? {
            ...base,
            inLibrary: true,
            monitored: base.monitored ?? true,
            badge,
            nextSearchAt: undefined,
          }
        : {
            ...base,
            inLibrary: false,
            monitored: undefined,
            badge: undefined,
            nextSearchAt: undefined,
          };
    },
    [changed, live],
  );
  const wallTitles = useMemo(
    () =>
      wall.status === "ok"
        ? wall.data.map((i) => current(i.title))
        : wall.status === "error"
          ? []
          : null,
    [wall, current],
  );
  const owned = useMemo(() => {
    const ids = new Set<string>();
    for (const t of wallTitles ?? []) if (t.inLibrary) ids.add(t.id);
    for (const t of Object.values(changed)) {
      const now = current(t);
      if (now.inLibrary) ids.add(now.id);
    }
    for (const [id, badge] of Object.entries(live)) if (badge) ids.add(id);
    return ids;
  }, [wallTitles, changed, live, current]);
  // A new step of a download's ring changes the wall but not who is in the library, so Explore keeps its set.
  const [ownedIds, setOwnedIds] = useState(owned);
  if (!sameIds(ownedIds, owned)) setOwnedIds(owned);
  // A query answered before (a backspace back to it) shows that answer while it is asked again.
  const held = answer.query !== q && q ? peek(api).search(q) : undefined;
  const results: Load<TitleSummary[]> = held
    ? { status: "ok", data: held.map(current) }
    : answer.query !== q
      ? { status: "loading" }
      : answer.load.status === "ok"
        ? { status: "ok", data: answer.load.data.map(current) }
        : answer.load;

  const [offExplore, setOffExplore] = useState<{
    ids: ReadonlySet<string>;
    undone: number;
  }>({ ids: new Set(), undone: 0 });
  const setNotInterested = useCallback((id: string, hidden: boolean) => {
    setOffExplore((prev) => {
      const ids = new Set(prev.ids);
      if (hidden) ids.add(id);
      else ids.delete(id);
      return { ids, undone: prev.undone + (hidden ? 0 : 1) };
    });
  }, []);
  // A removed title may be on the shelves again, and the answer held was taken while it was in the library.
  const askExploreAgain = useCallback(
    () => setOffExplore((prev) => ({ ...prev, undone: prev.undone + 1 })),
    [],
  );
  const forgetMark = useCallback(
    (id: string) =>
      setOffExplore((prev) => {
        if (!prev.ids.has(id)) return prev;
        const ids = new Set(prev.ids);
        ids.delete(id);
        return { ids, undone: prev.undone + 1 };
      }),
    [],
  );
  // What the owner just saw from the service is newer than any event before it.
  const keep = useCallback(
    (t: TitleSummary) => {
      if (t.inLibrary) {
        joinWall(t.id);
        // The service forgets the mark of a title that joins the library.
        forgetMark(t.id);
      }
      setChanged((c) => ({ ...c, [t.id]: t }));
      setLive((l) => {
        const rest = { ...l };
        delete rest[t.id];
        return rest;
      });
    },
    [joinWall, forgetMark],
  );
  const notify = useCallback<ToastRaise>(
    (text, more) =>
      setToast((prev) => ({
        kind: "ok",
        ...more,
        text,
        n: (prev?.n ?? 0) + 1,
      })),
    [],
  );
  const neighbours = useMemo(
    () =>
      route.name === "title"
        ? neighboursOf(sequenceOf(window.history.state), route.id)
        : {},
    [route],
  );

  const dismissToast = useCallback(() => setToast(null), []);

  // Built once per change, so the library (memoised) skips the keystrokes and ticks that do not touch it.
  const exploreControls = useMemo(
    () => (
      <ExploreControls
        discover={exploreView}
        onView={viewExplore}
        kind={shelfKind}
        onKind={setShelfKind}
      />
    ),
    [exploreView, viewExplore, shelfKind, setShelfKind],
  );
  const explore = useMemo(
    () => (
      <Suspense fallback={null}>
        <Explore
          api={api}
          owned={ownedIds}
          hidden={offExplore.ids}
          undone={offExplore.undone}
          onSelect={openTitle}
          discover={exploreView}
          onView={viewExplore}
          kind={shelfKind}
        />
      </Suspense>
    ),
    [api, ownedIds, offExplore, openTitle, exploreView, viewExplore, shelfKind],
  );
  const notice = useMemo(
    () =>
      wall.status === "error" ? (
        <ErrorState action={{ label: "Try again", onClick: retryWall }}>
          {wall.message}
        </ErrorState>
      ) : wall.status === "ok" && wall.data.length === 0 ? (
        <EmptyState>
          Your library is empty. Search for a movie or series to add it.
        </EmptyState>
      ) : undefined,
    [wall, retryWall],
  );
  const enterEmpty = useCallback(() => enter(), [enter]);

  return (
    <div
      className="app"
      data-screen={atFront ? "front" : "grid"}
      data-mode={onPage ? "page" : searching ? "search" : "library"}
      data-after-page={afterPage || undefined}
      data-cover={
        route.name === "title" || route.name === "person" || undefined
      }
    >
      {!onPage && (
        <a className="skip" href={hrefOf(route)} onClick={skip}>
          Skip to content
        </a>
      )}
      <p className="sr" role="status">
        {searching && !onPage && results.status === "ok"
          ? countOf(results.data.length)
          : ""}
      </p>
      <div
        ref={frontMain}
        className="front"
        role={atFront ? "main" : undefined}
        tabIndex={-1}
        data-landing=""
        inert={!atFront}
      >
        {atFront && <h1 className="sr">marquee</h1>}
        <Front
          api={api}
          items={wallTitles}
          width={width}
          height={height}
          onEnter={enterEmpty}
          onSelect={openTitle}
          art={wallSeen}
        />
        {atFront && wall.status === "error" && (
          <ErrorState action={{ label: "Try again", onClick: retryWall }}>
            {wall.message}
          </ErrorState>
        )}
        {atFront && wall.status === "ok" && wall.data.length === 0 && (
          <EmptyState action={{ label: "Add a title", onClick: () => enter() }}>
            Your library is empty. Search for a movie or series to add it.
          </EmptyState>
        )}
      </div>

      <div ref={gridScreen} className="grid-screen" inert={atFront}>
        <header
          className="top"
          inert={onPage}
          onClick={(e) =>
            e.target === e.currentTarget && searching && dismiss()
          }
        >
          <a
            className="mark"
            href="#/"
            aria-label="marquee, home"
            onClick={home}
          >
            <Wordmark />
            <QMark />
          </a>
          <div className="search">
            <svg className="search-icon" viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="11" cy="11" r="7" />
              <path d="M20 20l-4-4" />
            </svg>
            <input
              ref={bar}
              role="searchbox"
              type="text"
              aria-label="Search movies and series"
              placeholder="Title or year"
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              enterKeyHint="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query && (
              <Tip text="Clear search">
                <button type="button" className="search-clear" onClick={clear}>
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M7 7l10 10M17 7L7 17" />
                  </svg>
                </button>
              </Tip>
            )}
          </div>
          <nav className="nav" aria-label="Pages">
            <NavLink
              page="activity"
              name="Activity"
              detail={
                downloading > 0 ? `${downloading} downloading` : undefined
              }
              current={route.name === "activity"}
              onOpen={openPage("activity")}
            >
              <IconDownloads />
              {downloading > 0 && (
                <b aria-hidden="true">
                  {downloading > 99 ? "99+" : downloading}
                </b>
              )}
            </NavLink>
            <NavLink
              page="health"
              name="Health"
              detail={attention ? "something needs attention" : undefined}
              current={route.name === "health"}
              onOpen={openPage("health")}
            >
              <IconHealth />
              {attention && <i aria-hidden="true" />}
            </NavLink>
            <NavLink
              page="settings"
              name="Settings"
              current={route.name === "settings"}
              onOpen={openPage("settings")}
            >
              <IconSettings />
            </NavLink>
          </nav>
        </header>

        <div
          ref={gridMain}
          role={!atFront && !onPage ? "main" : undefined}
          tabIndex={-1}
          data-landing=""
        >
          {!atFront && !onPage && <h1 className="sr">{listName}</h1>}
          <div
            className="stage library-stage"
            aria-hidden={searching}
            inert={searching || onPage}
          >
            <div className="stage-in">
              <Library
                api={api}
                items={wallTitles}
                onSelect={openTitle}
                active={!atFront && !onPage}
                art={gridSeen}
                moving={movingTitles}
                exploring={base === "explore"}
                exploreControls={exploreControls}
                onExplore={openExplore}
                onLeaveExplore={leaveExplore}
                explore={explore}
                notice={notice}
              />
            </div>
          </div>

          {searching && (
            <>
              {!onPage && <div className="search-scrim" onClick={dismiss} />}
              <div
                className="search-panel"
                role="region"
                aria-label="Search results"
                inert={onPage}
              >
                {results.status === "error" && (
                  <ErrorState
                    fit="inline"
                    action={{
                      label: "Try again",
                      onClick: () => {
                        setAnswer({ query: "", load: { status: "loading" } });
                        setSearchTry((n) => n + 1);
                      },
                    }}
                  >
                    {results.message}
                  </ErrorState>
                )}
                {results.status === "loading" && <ResultsSkeleton />}
                {results.status === "ok" && results.data.length === 0 && (
                  <EmptyState fit="inline">
                    No titles match “{q}”. Try the original title or the year.
                  </EmptyState>
                )}
                {results.status === "ok" && results.data.length > 0 && (
                  <Results
                    api={api}
                    results={results.data}
                    onSelect={openTitle}
                  />
                )}
              </div>
            </>
          )}
        </div>
      </div>

      <Suspense fallback={null}>
        {route.name === "title" && (
          <TitleScreen
            key={route.id}
            api={api}
            id={route.id}
            seed={selected?.id === route.id ? current(selected) : undefined}
            onClose={closePage}
            onChanged={keep}
            onRemoved={(t: Title, deletedFiles: boolean) => {
              keep({
                ...t,
                inLibrary: false,
                monitored: undefined,
                badge: undefined,
              });
              askExploreAgain();
              closePage();
              notify(
                deletedFiles
                  ? `Removed “${t.title}” and deleted its files.`
                  : `Removed “${t.title}”. Its files are still on disk.`,
              );
            }}
            onToast={notify}
            onHidden={setNotInterested}
            onOpenTitle={openTitle}
            onOpenPerson={openPerson}
            neighbours={neighbours}
            onStep={stepTitle}
            keys={keys}
          />
        )}
        {route.name === "person" && (
          <PersonScreen
            key={route.id}
            api={api}
            id={route.id}
            seed={
              selectedPerson?.personId === route.id ? selectedPerson : undefined
            }
            onClose={closePage}
            onOpenTitle={openTitle}
          />
        )}
        {route.name === "health" && (
          <Health
            api={api}
            onClose={closePage}
            onToast={notify}
            onRescanned={refreshWall}
          />
        )}
        {route.name === "settings" && (
          <Settings
            onForget={onForget}
            api={api}
            profile={route.profile}
            onClose={closePage}
            onToast={notify}
          />
        )}
        {route.name === "activity" && (
          <Activity
            api={api}
            onClose={closePage}
            onChanged={keep}
            onToast={notify}
          />
        )}
      </Suspense>
      <Toaster toast={toast} onDismiss={dismissToast} />
    </div>
  );
}
