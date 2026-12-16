import {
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
  Season,
  Title,
  TitleSummary,
} from "./api/types";
import { AboutSections, FactList, Ratings, useAbout } from "./About";
import { ActionFold } from "./ActionFold";
import { AddBar } from "./AddBar";
import { Attempts } from "./Attempts";
import { Art } from "./Art";
import { codeOf, factsOf, nextWanted, seasonName } from "./episodes";
import { metaOf } from "./year";
import { FileRows } from "./FileRows";
import { isMissing } from "./FileParts";
import { HistoryList } from "./HistoryList";
import {
  IconBookmark,
  IconNotInterested,
  IconRescan,
  IconClapper,
  IconClose,
  IconDownloads,
  IconRetry,
  IconPause,
  IconSearch,
  IconSwap,
  IconTrash,
} from "./icons";
import { Say, Sk, TitleSkeleton } from "./Skeleton";
import { ErrorState } from "./State";
import { usePageTitle } from "./pageTitle";
import { ProfilePicker, defaultProfile } from "./ProfilePicker";
import { BackBar, Collapse, Overview, RemoveDialog } from "./TitleParts";
import { Tip } from "./Tip";
import { TrailerModal } from "./Trailer";
import { useEscape } from "./useEscape";
import { useQueue } from "./useQueue";
import { useStepping } from "./useStepping";
import type { Neighbours } from "./sequence";
import { useSubtitles } from "./Subtitles";
import { useProfiles } from "./useProfiles";
import { useNotInterested } from "./useNotInterested";
import { useTitleScreen } from "./useTitleScreen";
import type { ToastRaise } from "./Toast";
import { titleRescanSummary, waitOf } from "./words";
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

// Changes when a file arrives or goes, which is when subfit's answer may have changed; null while the title
// has no file, as subfit has nothing to say about it then.
const filesKey = (t: Title): string | null => {
  if (t.kind !== "series") return t.file ? t.file.name : null;
  const onDisk = t.seasons.reduce(
    (n, s) => n + s.episodes.filter((e) => e.state === "downloaded").length,
    0,
  );
  return onDisk > 0 ? String(onDisk) : null;
};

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
  another: { label: "Try another", icon: <IconRetry />, busy: "cancel" },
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

// The hero's poster column: 96px on a phone, clamp(120px, 16vw, 210px) above (title-screen.css).
const HERO_POSTER = "(max-width: 760px) 96px, 210px";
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
    onToast,
    onHidden,
  });
  const profiles = useProfiles(api);
  const [enter] = useState(
    () => !document.documentElement.hasAttribute("data-morph"),
  );
  const [season, setSeason] = useState<number | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [closing, setClosing] = useState(false);
  const [modal, setModal] = useState(false);
  const trailerButton = useRef<HTMLButtonElement>(null);
  const moreButton = useRef<HTMLButtonElement>(null);
  const [removing, setRemoving] = useState(false);
  const [onlyMissing, setOnlyMissing] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  // A new key remounts the release lists, so none keeps offering a release that was just blocklisted.
  const [listsKey, setListsKey] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const sentinel = useRef<HTMLDivElement>(null);
  const fold = useRef<number>(0);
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
    if (closing || open === null) return;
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
      (load.status === "error" ? "Can’t open this title" : seed?.title),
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
  const queue = useQueue(api, t);
  // An open row whose slot is no longer listed (filtered out, season gone) closes, or it would swallow the next
  // Esc and come back open, asking for its releases again, when it is listed again.
  const gone =
    open !== null &&
    t?.kind === "series" &&
    !chosen?.episodes.some(
      (e) => e.id === open && (!onlyMissing || isMissing(e.state)),
    );
  if (gone) {
    setClosing(false);
    setOpen(null);
  }
  // A title not yet added has no row once its releases are folded, so focus has nowhere else to go.
  const unadded = t ? !t.inLibrary : false;
  const wasOpen = useRef(false);
  useEffect(() => {
    const folded = wasOpen.current && open === null;
    wasOpen.current = open !== null;
    if (folded && unadded) moreButton.current?.focus({ preventScroll: true });
  }, [open, unadded]);
  const paused = inFlight && pausedOf(queue.downloads, id);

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
          load.status === "error" ? "Can’t open this title" : "Loading"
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
                sizes="100vw"
                eager
              />
            </div>
            <div className="ts-hero-in">
              <span className="ts-poster">
                <Art
                  src={api.imageUrl(seed.posterPath)}
                  title={seed.title}
                  year={seed.year}
                  sizes={HERO_POSTER}
                  eager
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
      `Deleted the file for ${what}. ${reSearch ? "Searching again." : "Choose a release below."}`,
    );
    if (!went) return;
    // Folding the row drops its list; remounting it first would ask AIOStreams for nothing.
    if (reSearch) return closeRow();
    setListsKey((k) => k + 1);
    openRow(episode?.id ?? "");
  };

  // Opens a file's releases where it already is; the view moves only when that is far down the screen.
  const reveal = (slot: string) => {
    openRow(slot);
    requestAnimationFrame(() => {
      const el = root.current?.querySelector<HTMLElement>(
        `[data-slot="${slot}"]`,
      );
      el?.querySelector<HTMLElement>(".fr-main")?.focus({
        preventScroll: true,
      });
      if (el && el.getBoundingClientRect().top > window.innerHeight * 0.5)
        el.scrollIntoView?.({
          behavior: reduced() ? "auto" : "smooth",
          block: "start",
        });
    });
  };
  const releasesInMore = !isSeries && !inLib && open === null && (
    <button
      key="releases"
      type="button"
      className="ts-act ts-quiet"
      onClick={() => reveal("")}
    >
      <IconSearch />
      <span className="ts-act-label">Choose release</span>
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
        if (Array.isArray(after)) queue.note(after);
        else queue.refresh();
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
          "Skipped the stuck release. Searching for another.",
        );
      case "replace":
        return reveal("");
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
          <Art
            src={api.imageUrl(t.backdropPath)}
            title=""
            year={t.year}
            sizes="100vw"
            eager
          />
        </div>
        <div className="ts-hero-in">
          <span className="ts-poster">
            <Art
              src={api.imageUrl(t.posterPath)}
              title={t.title}
              year={t.year}
              sizes={HERO_POSTER}
              eager
            />
          </span>
          <div className="ts-info">
            <h1 id="ts-h1">{t.title}</h1>
            <p className="ts-facts">{factsOf(t)}</p>
            <Ratings about={about} />
            {t.overview && <Overview text={t.overview} />}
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
                moreRef={moreButton}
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
        {(inLib || (!isSeries && open !== null)) && (
          <FileRows
            api={api}
            title={t}
            subs={subs}
            downloads={queue.downloads}
            busy={busy}
            open={open}
            closing={closing}
            onOpen={openRow}
            onClose={closeRow}
            seasons={ordered}
            season={chosen}
            onSeason={(n) => {
              setSeason(n);
              setOpen(null);
              setClosing(false);
            }}
            onlyMissing={onlyMissing}
            setOnlyMissing={setOnlyMissing}
            onSeasonMonitor={(on) =>
              chosen &&
              run(
                `season-${chosen.number}`,
                () => api.setSeasonMonitored(t.id, chosen.number, on),
                `${seasonName(chosen.number)} ${on ? "monitored" : "not monitored"}.`,
              )
            }
            onMonitor={(e) =>
              run(e.id, () => api.setEpisodeMonitored(t.id, e.id, !e.monitored))
            }
            onSearch={(e) =>
              run(
                `now-${e.id}`,
                () => api.searchEpisodeNow(t.id, e.id),
                `Searching for ${e.name} now.`,
              )
            }
            onWrong={wrongFile}
            onTryAnother={(downloadId) =>
              transfer(
                "cancel",
                () => api.cancelDownload(downloadId),
                "Skipped the stuck release. Searching for another.",
              )
            }
            listsKey={listsKey}
            onChanged={onChanged}
            onToast={onToast}
          />
        )}

        <AboutSections
          api={api}
          about={about}
          onOpen={onOpenTitle}
          onPerson={onOpenPerson}
        />

        {inLib && (
          <section className="ts-sec">
            <Collapse label="History" summary={<Attempts title={t} />}>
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

function defaultSeason(t: Title | null, ordered: Season[]): Season | undefined {
  if (!t || ordered.length === 0) return undefined;
  const next = nextWanted(t);
  if (next) return ordered.find((s) => s.number === next.season);
  return [...ordered].reverse().find((s) => s.number > 0) ?? ordered[0];
}
