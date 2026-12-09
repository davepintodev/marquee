import {
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Api } from "./api/client";
import type {
  CastMember,
  Download,
  Episode,
  HistoryEntry,
  LiveEvent,
  Season,
  Title,
  TitleSummary,
} from "./api/types";
import { AboutSections, FactList, Ratings, useAbout } from "./About";
import { ActionFold } from "./ActionFold";
import { AddBar } from "./AddBar";
import { Art } from "./Art";
import {
  codeOf,
  countsOf,
  factsOf,
  nextWanted,
  seasonName,
  seasonShort,
} from "./episodes";
import { metaOf } from "./year";
import { HistoryList } from "./HistoryList";
import {
  IconBookmark,
  IconButton,
  IconChevron,
  IconNotInterested,
  IconRescan,
  IconClapper,
  IconClose,
  IconDownloads,
  IconForward,
  IconPause,
  IconSearch,
  IconSwap,
  IconTrash,
} from "./icons";
import { Say, Sk, TitleSkeleton } from "./Skeleton";
import { ErrorState } from "./State";
import { usePageTitle } from "./pageTitle";
import { MonitorMark } from "./MonitorMark";
import { ProgressLine } from "./Progress";
import { ProfilePicker, defaultProfile } from "./ProfilePicker";
import { ReleaseList } from "./ReleaseList";
import { BackBar, Collapse, RemoveDialog } from "./TitleParts";
import { Tip } from "./Tip";
import { TrailerModal } from "./Trailer";
import { useEscape } from "./useEscape";
import { useLive } from "./useLive";
import { useStepping } from "./useStepping";
import type { Neighbours } from "./sequence";
import {
  SubBadge,
  SubtitleNote,
  subtitleWord,
  useSubtitles,
  type SubtitleMap,
} from "./Subtitles";
import { useProfiles } from "./useProfiles";
import { useNotInterested } from "./useNotInterested";
import { useTitleScreen } from "./useTitleScreen";
import { Workflow } from "./Workflow";
import type { ToastRaise } from "./Toast";
import { WrongFile } from "./WrongFile";
import { stateLabel, titleRescanSummary, waitLine, waitOf } from "./words";
import "./icons.css";
import "./title-screen.css";
import "./title-details.css";
import "./action-row.css";
import { Notice } from "./Notice";

interface Props {
  api: Api;
  id: string;
  seed?: TitleSummary;
  onClose: () => void;
  onChanged: (title: TitleSummary) => void;
  onRemoved: (title: Title, deletedFiles: boolean) => void;
  onToast: ToastRaise;
  onHidden: (id: string, hidden: boolean) => void;
  onOpenTitle?: (title: TitleSummary, list: TitleSummary[]) => void;
  onOpenPerson?: (person: CastMember) => void;
  neighbours?: Neighbours;
  onStep?: (title: TitleSummary) => void;
  // False while a screen over the app owns the keyboard.
  keys?: boolean;
}

const dateOf = (iso: string) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });

// Changes when a file arrives or goes, which is when subfit's answer may have changed.
const filesKey = (t: Title) =>
  t.kind === "series"
    ? String(
        t.seasons.reduce(
          (n, s) =>
            n + s.episodes.filter((e) => e.state === "downloaded").length,
          0,
        ),
      )
    : (t.badge?.state ?? "");

type Primary =
  | "search"
  | "searching"
  | "monitor"
  | "pause"
  | "resume"
  | "another"
  | "replace"
  | "recheck";

// A series reads as paused only when nothing of it is still moving.
const pausedOf = (downloads: Download[], id: string) => {
  const mine = downloads.filter((d) => d.titleId === id);
  return (
    mine.some((d) => d.state === "paused") &&
    !mine.some((d) => d.state === "downloading" || d.state === "caching")
  );
};

const PRIMARY: Record<
  Primary,
  { label: string; icon: ReactNode; busy: string }
> = {
  search: { label: "Search now", icon: <IconSearch />, busy: "search" },
  searching: { label: "Searching…", icon: <IconSearch />, busy: "search" },
  monitor: {
    label: "Monitor",
    icon: <IconBookmark on={false} />,
    busy: "monitor",
  },
  pause: { label: "Pause", icon: <IconPause />, busy: "pause" },
  resume: { label: "Resume", icon: <IconDownloads />, busy: "resume" },
  another: { label: "Try another", icon: <IconForward />, busy: "cancel" },
  replace: { label: "Replace file", icon: <IconSwap />, busy: "replace" },
  recheck: { label: "Recheck files", icon: <IconRescan />, busy: "rescan" },
};

function primaryOf(t: Title, paused: boolean): Primary {
  switch (t.badge?.state) {
    case "searching":
      return "searching";
    case "downloading":
    case "caching":
      return paused ? "resume" : "pause";
    case "stalled":
      return "another";
    case "missing":
      return t.monitored === false ? "monitor" : "search";
    case "downloaded":
      return t.kind === "movie" ? "replace" : "recheck";
    default:
      return "search";
  }
}

const FOLD_MS = 200;
const reduced = () =>
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function TitleScreen({
  api,
  id,
  seed,
  onClose,
  onChanged,
  onRemoved,
  onToast,
  onHidden,
  onOpenTitle,
  onOpenPerson,
  neighbours = {},
  onStep,
  keys = true,
}: Props) {
  const { load, setLoad, busy, error, run, remove, reload } = useTitleScreen({
    api,
    id,
    seed,
    onChanged,
    onRemoved,
    onToast,
  });
  const about = useAbout(api, id);
  const notInterested = useNotInterested({
    api,
    id,
    title: load.status === "ok" ? load.title : null,
    about: about.status === "ok" ? about.about : null,
    onClose,
    onToast,
    onHidden,
  });
  const profiles = useProfiles(api);
  const [enter] = useState(
    () => !document.documentElement.hasAttribute("data-morph"),
  );
  const [season, setSeason] = useState<number | null>(null);
  const [seasonOpen, setSeasonOpen] = useState(true);
  const [open, setOpen] = useState<string | null>(null);
  const [closing, setClosing] = useState(false);
  const [modal, setModal] = useState(false);
  const trailerButton = useRef<HTMLButtonElement>(null);
  const moreButton = useRef<HTMLButtonElement>(null);
  const [pausedFor, setPausedFor] = useState<string | null>(null);
  const notePaused = (downloads: Download[]) =>
    setPausedFor(pausedOf(downloads, id) ? id : null);
  const [removing, setRemoving] = useState(false);
  const [onlyMissing, setOnlyMissing] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  // A new key remounts the release lists, so none keeps offering a release that was just blocklisted; `pick` starts a movie's list at once.
  const [lists, setLists] = useState({ key: 0, pick: false });
  const root = useRef<HTMLDivElement>(null);
  const sentinel = useRef<HTMLDivElement>(null);
  const fold = useRef<number>(0);
  const [releasesFor, setReleasesFor] = useState<string | null>(null);
  const releasesHead = useRef<HTMLHeadingElement>(null);
  const jumpToReleases = useRef(false);

  const jumpNow = useCallback(() => {
    releasesHead.current?.focus({ preventScroll: true });
    releasesHead.current?.scrollIntoView?.({
      behavior: reduced() ? "auto" : "smooth",
      block: "start",
    });
  }, []);

  useEffect(() => {
    if (releasesFor === null || !jumpToReleases.current) return;
    jumpToReleases.current = false;
    jumpNow();
  }, [releasesFor, jumpNow]);

  useEffect(() => {
    const opener = document.activeElement;
    root.current?.focus({ preventScroll: true });
    return () => {
      window.clearTimeout(fold.current);
      if (opener instanceof HTMLElement && opener.isConnected)
        opener.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    const el = sentinel.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      ([e]) => setScrolled(!e.isIntersecting),
      { root: root.current, threshold: 0 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [load.status]);

  const openRow = useCallback((episode: string) => {
    window.clearTimeout(fold.current);
    setClosing(false);
    setOpen(episode);
  }, []);

  const closeRow = useCallback(() => {
    window.clearTimeout(fold.current);
    if (reduced()) return setOpen(null);
    setClosing(true);
    fold.current = window.setTimeout(() => {
      setOpen(null);
      setClosing(false);
    }, FOLD_MS);
  }, []);

  // While a release list is open, or folding, Esc belongs to it; only after that does App's Esc leave the page.
  useEscape(open !== null, () => {
    if (closing || !open) return;
    const row = open;
    closeRow();
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLElement>(`[data-ep="${row}"]`)
        ?.focus({ preventScroll: true }),
    );
  });

  const swipe = useStepping(
    neighbours,
    (to) => onStep?.(to),
    keys && !modal && !removing,
  );
  const trailerKey = about.status === "ok" ? about.about.trailerKey : undefined;

  const t = load.status === "ok" ? load.title : null;
  usePageTitle(
    t?.title ??
      (load.status === "error" ? "Can't open this title" : seed?.title),
  );
  const subs = useSubtitles(api, id, t?.inLibrary ? filesKey(t) : null);
  const ordered = useMemo(
    () =>
      t
        ? [...t.seasons].sort((a, b) =>
            a.number === 0 ? 1 : b.number === 0 ? -1 : a.number - b.number,
          )
        : [],
    [t],
  );
  const chosen =
    ordered.find((s) => s.number === season) ?? defaultSeason(t, ordered);
  const badgeState = t?.inLibrary ? t.badge?.state : undefined;
  const inFlight = badgeState === "downloading" || badgeState === "caching";
  const [queueReads, setQueueReads] = useState(0);
  useLive(api, (e: LiveEvent) => {
    if (
      e.type === "reconnected" ||
      e.type === "downloads" ||
      (e.type === "title" && e.data.titleId === id) ||
      // A pause or resume made elsewhere changes no badge, so only progress tells of it.
      (e.type === "progress" &&
        e.data.titleId === id &&
        (e.data.state === "paused") !== (pausedFor === id))
    )
      setQueueReads((n) => n + 1);
  });
  useEffect(() => {
    if (!inFlight) return;
    const ctl = new AbortController();
    api.downloads(ctl.signal).then(
      ({ downloads }) =>
        !ctl.signal.aborted &&
        setPausedFor(pausedOf(downloads, id) ? id : null),
      () => !ctl.signal.aborted && setPausedFor(null),
    );
    return () => ctl.abort();
  }, [api, id, inFlight, queueReads]);
  const paused = inFlight && pausedFor === id;

  if (!t) {
    return (
      <div
        className="ts"
        data-enter={enter || undefined}
        ref={root}
        role="main"
        tabIndex={-1}
        data-landing=""
        aria-label={
          load.status === "error" ? "Can't open this title" : "Loading"
        }
        {...swipe}
      >
        <BackBar
          solid={!seed}
          onClose={onClose}
          neighbours={neighbours}
          onStep={onStep}
        />
        {seed && (
          // What the list already knew, so the clicked poster has somewhere to land while the full title loads.
          <div className="ts-hero">
            <div className="ts-backdrop" aria-hidden="true">
              <Art
                src={api.imageUrl(seed.backdropPath)}
                title=""
                year={seed.year}
              />
            </div>
            <div className="ts-hero-in">
              <span className="ts-poster">
                <Art
                  src={api.imageUrl(seed.posterPath)}
                  title={seed.title}
                  year={seed.year}
                />
              </span>
              <div className="ts-info">
                <h1 id="ts-h1">{seed.title}</h1>
                <p className="ts-facts">{metaOf(seed)}</p>
                {/* Empty blocks of the loaded screen's height, so its text does not jump up when the rest arrives. */}
                <div className="ts-rates" data-wait="true" aria-hidden="true" />
                {seed.overview && (
                  <p className="ts-overview">{seed.overview}</p>
                )}
                <div className="ts-actions ts-ghost sk" aria-hidden="true" />
                <div className="ts-factlist ts-ghost sk" aria-hidden="true" />
              </div>
            </div>
          </div>
        )}
        <div className="ts-body">
          {load.status !== "error" ? (
            <div className="sk-stack" aria-busy="true">
              <Say>Loading</Say>
              {!seed && (
                <div className="sk-title" aria-hidden="true">
                  <Sk shape="poster" />
                  <div>
                    <Sk shape="head" width="min(420px, 90%)" />
                    <Sk shape="line" width={120} />
                    <Sk shape="line" width="min(560px, 100%)" />
                    <Sk shape="line" width="min(480px, 80%)" />
                    <Sk
                      shape="row"
                      width="min(280px, 100%)"
                      style={{ height: 48 }}
                    />
                  </div>
                </div>
              )}
              <TitleSkeleton />
            </div>
          ) : (
            <ErrorState
              fit="page"
              action={{ label: "Try again", onClick: reload }}
            >
              {load.message}
            </ErrorState>
          )}
        </div>
      </div>
    );
  }

  const isSeries = t.kind === "series";
  const inLib = t.inLibrary;
  const retry = (h: HistoryEntry) =>
    run(h.id, () => api.retry(h.id), `Searching for “${t.title}” again.`);
  const monitored = t.monitored !== false;
  const movieHasFile = !isSeries && t.badge?.state === "downloaded";
  const movieSub = isSeries ? undefined : subs.get("");
  const searchNow = () =>
    run("search", () => api.searchNow(t.id), `Searching for “${t.title}” now.`);
  const searching = waitOf(t) === "searching";

  const wrongFile = async (episode: Episode | undefined, reSearch: boolean) => {
    const what = episode
      ? `${codeOf(chosen?.number ?? 0, episode.number)} ${episode.name}`
      : `“${t.title}”`;
    const went = await run(
      `wrong-${episode?.id ?? "movie"}`,
      () => api.markWrongFile(t.id, episode?.id, reSearch),
      `Deleted the file for ${what}. ${reSearch ? "Searching for another release." : "Pick another release."}`,
    );
    if (!went) return;
    setLists((l) => ({ key: l.key + 1, pick: !reSearch }));
    if (!episode) return;
    if (reSearch) closeRow();
    else openRow(episode.id);
  };

  const releasesShown = releasesFor === t.id || lists.pick || isSeries;
  const showReleases = () => {
    if (releasesShown && !isSeries) return jumpNow();
    jumpToReleases.current = true;
    setReleasesFor(t.id);
  };
  const releasesInMore = !releasesShown && !inLib && (
    <button
      key="releases"
      type="button"
      className="ts-act ts-quiet"
      onClick={showReleases}
    >
      <IconSearch />
      <span className="ts-act-label">Search releases</span>
    </button>
  );

  const trailer = trailerKey && (
    <Tip text="Trailer">
      <button
        ref={trailerButton}
        type="button"
        className="ts-act ts-quiet ts-act-icon"
        aria-label="Trailer"
        aria-haspopup="dialog"
        data-open={modal || undefined}
        onClick={() => setModal(true)}
      >
        <IconClapper />
      </button>
    </Tip>
  );

  const monitorWord = monitored ? "Monitored" : "Monitor";
  const monitor = (
    <Tip text={monitored ? "Monitored · stop monitoring" : "Monitor"}>
      <button
        type="button"
        className="ts-act ts-quiet ts-act-icon ts-act-mon"
        aria-label={monitorWord}
        aria-pressed={monitored}
        aria-disabled={busy === "monitor"}
        onClick={() =>
          busy !== "monitor" &&
          run("monitor", () => api.setMonitored(t.id, !monitored))
        }
      >
        <IconBookmark on={monitored} />
      </button>
    </Tip>
  );

  const kind = inLib ? primaryOf(t, paused) : null;
  const transfer = (
    key: "pause" | "resume" | "cancel",
    call: () => Promise<unknown>,
    said?: string,
  ) =>
    run(
      key,
      async () => {
        const after = await call();
        if (Array.isArray(after)) notePaused(after);
        else setPausedFor(null);
        return api.title(t.id);
      },
      said,
    );
  const actPrimary = (k: Primary) => {
    switch (k) {
      case "search":
        return !searching && searchNow();
      case "monitor":
        return run("monitor", () => api.setMonitored(t.id, true));
      case "pause":
        return transfer("pause", () => api.pauseTitleDownloads(t.id));
      case "resume":
        return transfer("resume", () => api.resumeTitleDownloads(t.id));
      case "another":
        return transfer(
          "cancel",
          () => api.cancelTitleDownloads(t.id),
          "Dropped the stalled release. Looking for another.",
        );
      case "replace":
        return showReleases();
      case "recheck":
        return run(
          "rescan",
          () => api.rescanTitle(t.id),
          (after) => titleRescanSummary(t, after),
        );
    }
  };
  const p = kind && PRIMARY[kind];
  const working =
    !!p &&
    (busy === p.busy ||
      kind === "searching" ||
      (kind === "search" && searching));
  const primary = kind && p && (
    <button
      type="button"
      className="btn-primary ts-act ts-act-primary"
      aria-disabled={working}
      aria-busy={working}
      onClick={() => !working && actPrimary(kind)}
    >
      {working ? <Sk shape="dot" /> : p.icon}
      <span className="ts-act-label">{p.label}</span>
    </button>
  );
  const moving = kind === "pause" || kind === "resume";

  return (
    <div
      className="ts"
      data-enter={enter || undefined}
      ref={root}
      role="main"
      tabIndex={-1}
      data-landing=""
      aria-labelledby="ts-h1"
      {...swipe}
    >
      <BackBar
        title={t.title}
        solid={scrolled}
        onClose={onClose}
        neighbours={neighbours}
        onStep={onStep}
      />

      <div className="ts-hero">
        <div className="ts-backdrop" aria-hidden="true">
          <Art src={api.imageUrl(t.backdropPath)} title="" year={t.year} />
        </div>
        <div className="ts-hero-in">
          <span className="ts-poster">
            <Art
              src={api.imageUrl(t.posterPath)}
              title={t.title}
              year={t.year}
            />
          </span>
          <div className="ts-info">
            <h1 id="ts-h1">{t.title}</h1>
            <p className="ts-facts">{factsOf(t)}</p>
            <Ratings about={about} />
            {t.overview && <p className="ts-overview">{t.overview}</p>}
            {error && <Notice tone="error">{error}</Notice>}
            {inLib ? (
              <div className="ts-actions">
                {primary}
                {trailer}
                {kind !== "monitor" && monitor}
                <ActionFold toggleRef={moreButton}>
                  {(close) => (
                    <>
                      {moving && (
                        <button
                          type="button"
                          className="ts-act ts-quiet"
                          aria-disabled={busy === "cancel"}
                          onClick={() => {
                            if (busy === "cancel") return;
                            close();
                            transfer(
                              "cancel",
                              () => api.cancelTitleDownloads(t.id),
                              `Cancelled the download of “${t.title}”. Looking for other releases.`,
                            );
                          }}
                        >
                          <IconClose />
                          <span className="ts-act-label">Cancel download</span>
                        </button>
                      )}
                      {kind !== "recheck" && (
                        <button
                          type="button"
                          className="ts-act ts-quiet"
                          aria-disabled={busy === "rescan"}
                          aria-busy={busy === "rescan"}
                          onClick={() =>
                            busy !== "rescan" &&
                            run(
                              "rescan",
                              () => api.rescanTitle(t.id),
                              (after) => titleRescanSummary(t, after),
                            )
                          }
                        >
                          {busy === "rescan" ? (
                            <Sk shape="dot" />
                          ) : (
                            <IconRescan />
                          )}
                          <span className="ts-act-label">
                            {isSeries ? "Recheck files" : "Recheck file"}
                          </span>
                        </button>
                      )}
                      {profiles && (
                        <ProfilePicker
                          profiles={profiles}
                          value={t.profile ?? defaultProfile(profiles, t.kind)}
                          onChange={(name) =>
                            run(
                              "profile",
                              () => api.setProfile(t.id, name),
                              `“${t.title}” now uses the ${name} profile.`,
                            )
                          }
                        />
                      )}
                      <button
                        type="button"
                        className="ts-act ts-quiet ts-act-danger"
                        aria-haspopup="dialog"
                        aria-disabled={busy === "remove"}
                        onClick={() => {
                          if (busy === "remove") return;
                          close();
                          setRemoving(true);
                        }}
                      >
                        <IconTrash />
                        <span className="ts-act-label">Remove…</span>
                      </button>
                    </>
                  )}
                </ActionFold>
              </div>
            ) : (
              <AddBar
                api={api}
                profiles={profiles}
                title={t}
                onChanged={onChanged}
                onToast={onToast}
                onAdded={(added) => setLoad({ status: "ok", title: added })}
                trailer={trailer}
                more={
                  (releasesInMore || notInterested.offered) && (
                    <>
                      {notInterested.offered && !notInterested.hidden && (
                        <button
                          type="button"
                          className="ts-act ts-quiet"
                          aria-disabled={notInterested.busy}
                          onClick={notInterested.mark}
                        >
                          <IconNotInterested />
                          <span className="ts-act-label">Not interested</span>
                        </button>
                      )}
                      {releasesInMore}
                    </>
                  )
                }
              />
            )}
            {notInterested.hidden && (
              <Notice
                tone="quiet"
                action={{ label: "Undo", onClick: notInterested.undo }}
              >
                You are not interested in this title, so Explore leaves it out.
              </Notice>
            )}
            {notInterested.error && (
              <Notice tone="error">{notInterested.error}</Notice>
            )}
            {isSeries && !inLib && (
              <p className="ts-hint">
                Seasons and episodes show up once the series is added.
              </p>
            )}
            <FactList about={about} />
          </div>
        </div>
      </div>
      <div ref={sentinel} className="ts-sentinel" aria-hidden="true" />

      {removing && (
        <RemoveDialog
          title={t}
          busy={busy === "remove"}
          page={root}
          opener={moreButton}
          onRemove={(deleteFiles) => {
            setRemoving(false);
            remove(t, deleteFiles);
          }}
          onClose={() => setRemoving(false)}
        />
      )}

      {modal && trailerKey && (
        <TrailerModal
          title={t.title}
          videoKey={trailerKey}
          page={root}
          opener={trailerButton}
          onClose={() => setModal(false)}
        />
      )}

      <div className="ts-body">
        {inLib && (
          <Workflow
            api={api}
            title={t}
            subtitle={movieSub}
            paused={paused}
            onChoose={(episode) => {
              if (episode) {
                openRow(episode);
                requestAnimationFrame(() =>
                  document
                    .querySelector<HTMLElement>(`[data-ep="${episode}"]`)
                    ?.scrollIntoView?.({
                      behavior: reduced() ? "auto" : "smooth",
                      block: "center",
                    }),
                );
              } else showReleases();
            }}
            wrongFile={
              movieHasFile && (
                <WrongFile
                  what={`“${t.title}”`}
                  shared={[]}
                  busy={busy === "wrong-movie"}
                  onChoose={(reSearch) => wrongFile(undefined, reSearch)}
                />
              )
            }
          />
        )}

        {isSeries && inLib && chosen && (
          <section className="ts-sec" aria-labelledby="ts-eps">
            <div className="ts-sec-head">
              <h2 id="ts-eps">Episodes</h2>
            </div>

            <SeasonStrip
              seasons={ordered}
              chosen={chosen.number}
              onChoose={(n) => {
                setSeason(n);
                setSeasonOpen(true);
                setOpen(null);
                setClosing(false);
              }}
            />

            <SeasonBar
              season={chosen}
              expanded={seasonOpen}
              onToggle={() => {
                setSeasonOpen(!seasonOpen);
                setOpen(null);
                setClosing(false);
              }}
              busy={busy === `season-${chosen.number}`}
              onlyMissing={onlyMissing}
              setOnlyMissing={setOnlyMissing}
              onMonitor={(on) =>
                run(
                  `season-${chosen.number}`,
                  () => api.setSeasonMonitored(t.id, chosen.number, on),
                  `${seasonName(chosen.number)} ${on ? "monitored" : "not monitored"}.`,
                )
              }
            />

            <div id="ts-season-list" hidden={!seasonOpen}>
              <ul
                className="ts-eps"
                aria-label={`${seasonName(chosen.number)} episodes`}
              >
                {chosen.episodes
                  .filter(
                    (e) =>
                      !onlyMissing ||
                      (e.state !== "downloaded" && e.state !== "unaired"),
                  )
                  .map((e) => {
                    const expanded = open === e.id;
                    return (
                      <EpisodeRow
                        key={e.id}
                        episode={e}
                        season={chosen}
                        expanded={expanded}
                        closing={expanded && closing}
                        subtitles={subs}
                        autoBusy={busy === `now-${e.id}`}
                        monitorBusy={busy === e.id}
                        exception={exceptionOf(chosen, e.monitored)}
                        onToggle={() =>
                          expanded && !closing ? closeRow() : openRow(e.id)
                        }
                        onAuto={() =>
                          run(
                            `now-${e.id}`,
                            () => api.searchEpisodeNow(t.id, e.id),
                            `Searching for ${e.name} now.`,
                          )
                        }
                        onMonitor={() =>
                          run(e.id, () =>
                            api.setEpisodeMonitored(t.id, e.id, !e.monitored),
                          )
                        }
                        wrong={
                          e.state === "downloaded" && (
                            <WrongFile
                              what={`${codeOf(chosen.number, e.number)} ${e.name}`}
                              shared={sharedWith(e, chosen)}
                              busy={busy === `wrong-${e.id}`}
                              onChoose={(reSearch) => wrongFile(e, reSearch)}
                            />
                          )
                        }
                      >
                        <ReleaseList
                          key={lists.key}
                          api={api}
                          titleId={t.id}
                          titleName={t.title}
                          episodeId={e.id}
                          what={`${seasonName(chosen.number)} · ${e.name}`}
                          hasFile={e.state === "downloaded"}
                          onChanged={onChanged}
                          onToast={onToast}
                        />
                      </EpisodeRow>
                    );
                  })}
                {onlyMissing &&
                  chosen.episodes.every(
                    (e) => e.state === "downloaded" || e.state === "unaired",
                  ) && (
                    <li className="ts-none">
                      Nothing is missing from this season.
                    </li>
                  )}
              </ul>
            </div>
          </section>
        )}

        {isSeries && inLib && !chosen && (
          <section className="ts-sec">
            <Notice tone="quiet">
              This series has no episodes listed yet.
            </Notice>
          </section>
        )}

        {!isSeries && releasesShown && (
          <section className="ts-sec ts-rel" aria-labelledby="ts-rel">
            <div className="ts-sec-head">
              <h2 id="ts-rel" ref={releasesHead} tabIndex={-1}>
                Releases
              </h2>
            </div>
            <ReleaseList
              key={lists.key}
              api={api}
              titleId={t.id}
              titleName={t.title}
              what={t.title}
              hasFile={movieHasFile}
              manual={releasesFor !== t.id && !lists.pick}
              onChanged={onChanged}
              onToast={onToast}
            />
          </section>
        )}

        <AboutSections
          api={api}
          about={about}
          onOpen={onOpenTitle}
          onPerson={onOpenPerson}
        />

        {inLib && (
          <section className="ts-sec">
            <Collapse label="History" summary={<ProgressLine title={t} />}>
              <HistoryList
                entries={t.history ?? []}
                retrying={busy}
                onRetry={retry}
                empty="Nothing has happened yet."
              />
            </Collapse>
          </section>
        )}
      </div>
    </div>
  );
}

function EpisodeRow({
  episode: e,
  season,
  expanded,
  closing,
  subtitles,
  autoBusy,
  monitorBusy,
  exception,
  onToggle,
  onAuto,
  onMonitor,
  wrong,
  children,
}: {
  episode: Episode;
  season: Season;
  expanded: boolean;
  closing: boolean;
  subtitles: SubtitleMap;
  autoBusy: boolean;
  monitorBusy: boolean;
  exception: "on" | "off" | null;
  onToggle: () => void;
  onAuto: () => void;
  onMonitor: () => void;
  wrong: React.ReactNode;
  children: React.ReactNode;
}) {
  const aired = e.state !== "unaired";
  const done = e.state === "downloaded";
  const spinning = autoBusy || e.state === "searching";
  const downloading = e.state === "downloading" || e.state === "caching";
  const panel = `ts-panel-${e.id}`;
  const word = stateLabel(e);
  const wait =
    e.monitored && (e.state === "wanted" || e.state === "not_found")
      ? waitLine(e.state, e.nextSearchAt)
      : null;
  const sub = done ? subtitles.get(e.id) : undefined;
  const busyLabel =
    e.state === "caching"
      ? "Caching now"
      : downloading
        ? "Downloading now"
        : null;
  return (
    <li
      className="ts-ep"
      data-open={expanded}
      data-off={!e.monitored}
      data-done={done}
      data-state={e.state}
    >
      <div className="ts-ep-row">
        <MonitorMark
          have={done}
          on={e.monitored}
          name={e.name}
          busy={monitorBusy}
          onToggle={onMonitor}
        />
        <button
          type="button"
          className="ts-ep-main"
          data-ep={e.id}
          aria-expanded={aired ? expanded : undefined}
          aria-controls={expanded ? panel : undefined}
          aria-disabled={!aired}
          aria-label={`${codeOf(season.number, e.number)} ${e.name}, ${word}${sub ? `, subtitles ${subtitleWord(sub)}` : ""}${aired ? ". Choose a release" : ""}`}
          onClick={() => aired && onToggle()}
        >
          <span className="ts-ep-name">
            <span>
              <span className="ts-ep-n">
                {String(e.number).padStart(2, "0")}
              </span>
              {e.name}
              {exception === "off" && (
                <em className="ts-flag">Not monitored</em>
              )}
              {exception === "on" && (
                <em className="ts-flag on">
                  <IconBookmark on />
                  Monitored
                </em>
              )}
            </span>
            <small>
              {dateOf(e.airDate)}
              {wait && ` · ${wait.charAt(0).toLowerCase()}${wait.slice(1)}`}
            </small>
          </span>
          <span className="ts-ep-end">
            {sub && <SubBadge file={sub} />}
            <span className="st" data-state={e.state}>
              {word}
            </span>
            {aired && (
              <span className="ts-ep-hint">
                {expanded ? "Hide releases" : "Choose release"}
              </span>
            )}
          </span>
        </button>
        {aired ? (
          <IconButton
            label={
              busyLabel ??
              (done ? "Search again automatically" : "Search automatically")
            }
            name={`${busyLabel ?? "Search automatically for"} ${e.name}`}
            quiet
            className="ts-find"
            data-here={done}
            aria-disabled={spinning || downloading}
            aria-busy={spinning}
            onClick={() => !spinning && !downloading && onAuto()}
          >
            {spinning ? <Sk shape="dot" /> : <IconSearch />}
          </IconButton>
        ) : (
          <span className="ts-find-ph" aria-hidden="true" />
        )}
      </div>
      {expanded && (
        <div className="ts-ep-wrap" data-closing={closing} id={panel}>
          <div className="ts-ep-panel">
            <div className="ts-ep-panel-in">
              {sub && <SubtitleNote file={sub} />}
              {wrong && <div className="ts-ep-wrong">{wrong}</div>}
              {children}
            </div>
          </div>
        </div>
      )}
    </li>
  );
}

function sharedWith(e: Episode, s: Season): string[] {
  return (e.sharedEpisodes ?? [])
    .filter((id) => id !== e.id)
    .map((id) => s.episodes.find((x) => x.id === id))
    .filter((x): x is Episode => x !== undefined)
    .map((x) => `${codeOf(s.number, x.number)} ${x.name}`);
}

function exceptionOf(s: Season, monitored: boolean): "on" | "off" | null {
  const on = s.episodes.filter((e) => e.monitored).length;
  if (on === 0 || on === s.episodes.length) return null;
  return on * 2 >= s.episodes.length
    ? monitored
      ? null
      : "off"
    : monitored
      ? "on"
      : null;
}

function defaultSeason(t: Title | null, ordered: Season[]): Season | undefined {
  if (!t || ordered.length === 0) return undefined;
  const next = nextWanted(t);
  if (next) return ordered.find((s) => s.number === next.season);
  return [...ordered].reverse().find((s) => s.number > 0) ?? ordered[0];
}

function SeasonBar({
  season,
  expanded,
  onToggle,
  busy,
  onlyMissing,
  setOnlyMissing,
  onMonitor,
}: {
  season: Season;
  expanded: boolean;
  onToggle: () => void;
  busy: boolean;
  onlyMissing: boolean;
  setOnlyMissing: (v: boolean) => void;
  onMonitor: (on: boolean) => void;
}) {
  const c = countsOf(season);
  const aired = c.total - c.unaired;
  const on = season.episodes.filter((e) => e.monitored).length;
  const all = on === season.episodes.length;
  const rest = [
    c.missing ? `${c.missing} missing` : "",
    c.unaired ? `${c.unaired} not aired` : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <div className="ts-season-bar">
      <h3 className="ts-season-title">
        <button
          type="button"
          className="fold-btn ts-season-toggle"
          aria-expanded={expanded}
          aria-controls="ts-season-list"
          onClick={onToggle}
        >
          <b>{seasonName(season.number)}</b>
          <span className="ts-season-sum">
            <em>{`${c.downloaded} of ${aired}`}</em>
            {rest && ` · ${rest}`}
          </span>
          <IconChevron open={expanded} />
        </button>
      </h3>
      <div className="ts-season-tools">
        {expanded && (
          <div
            className="rl-filters"
            role="group"
            aria-label="Which episodes to list"
          >
            <button
              type="button"
              className="rl-chip"
              aria-pressed={!onlyMissing}
              onClick={() => setOnlyMissing(false)}
            >
              All
            </button>
            <button
              type="button"
              className="rl-chip"
              aria-pressed={onlyMissing}
              onClick={() => setOnlyMissing(true)}
            >
              Missing
            </button>
          </div>
        )}
        {season.episodes.length > 0 && (
          <button
            type="button"
            className="ul-link ts-mon with-icon"
            aria-pressed={all}
            aria-disabled={busy}
            onClick={() => onMonitor(!all)}
          >
            <IconBookmark on={on > 0} />
            {all
              ? "Monitoring season"
              : on === 0
                ? "Monitor season"
                : `Monitoring ${on} of ${season.episodes.length}`}
          </button>
        )}
      </div>
    </div>
  );
}

function SeasonStrip({
  seasons,
  chosen,
  onChoose,
}: {
  seasons: Season[];
  chosen: number;
  onChoose: (n: number) => void;
}) {
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  useEffect(() => {
    const i = seasons.findIndex((s) => s.number === chosen);
    const el = tabs.current[i];
    const strip = el?.parentElement;
    if (el && strip)
      strip.scrollLeft =
        el.offsetLeft - strip.clientWidth / 2 + el.offsetWidth / 2;
  }, [chosen, seasons]);
  const onKey = (e: KeyboardEvent) => {
    const i = seasons.findIndex((s) => s.number === chosen);
    const go =
      e.key === "ArrowRight"
        ? i + 1
        : e.key === "ArrowLeft"
          ? i - 1
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? seasons.length - 1
              : -1;
    if (go < 0 || go >= seasons.length) return;
    e.preventDefault();
    onChoose(seasons[go].number);
    tabs.current[go]?.focus({ preventScroll: true });
  };
  return (
    <div
      className="ts-strip"
      role="tablist"
      aria-label="Seasons"
      onKeyDown={onKey}
    >
      {seasons.map((s, i) => {
        const c = countsOf(s);
        const aired = c.total - c.unaired;
        const on = s.number === chosen;
        return (
          <button
            key={s.number}
            ref={(el) => {
              tabs.current[i] = el;
            }}
            type="button"
            role="tab"
            className="ts-tab"
            aria-selected={on}
            tabIndex={on ? 0 : -1}
            aria-label={`${seasonName(s.number)}, ${c.downloaded} of ${aired} downloaded`}
            onClick={() => onChoose(s.number)}
          >
            <b>{seasonShort(s.number)}</b>
          </button>
        );
      })}
    </div>
  );
}
