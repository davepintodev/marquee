import {
  type KeyboardEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Api } from "./api/client";
import type {
  Episode,
  HistoryEntry,
  Season,
  Title,
  TitleSummary,
} from "./api/types";
import { AboutSections, FactList, Ratings, useAbout } from "./About";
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
  IconFlip,
  IconPlay,
  IconSearch,
} from "./icons";
import { Say, Sk } from "./Skeleton";
import { ErrorState } from "./State";
import { MonitorMark } from "./MonitorMark";
import { ProgressLine, Wait } from "./Progress";
import { ProfilePicker, defaultProfile } from "./ProfilePicker";
import { ReleaseList } from "./ReleaseList";
import { CardChrome, Collapse, RemoveBlock } from "./TitleParts";
import { TrailerScreen } from "./Trailer";
import { useEscape } from "./useEscape";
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
import type { ToastRaise } from "./Toast";
import { WrongFile } from "./WrongFile";
import { stateLabel, titleRescanSummary, waitLine, waitOf } from "./words";
import "./icons.css";
import "./title-screen.css";
import "./title-details.css";
import "./title-card.css";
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

const FOLD_MS = 200;

// The side the next card comes in from: set by a step, read by the card that mounts for it.
let stepFrom: "prev" | "next" | null = null;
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
  const [flipped, setFlipped] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [from] = useState(() => stepFrom);
  const playButton = useRef<HTMLButtonElement>(null);
  const flipButton = useRef<HTMLButtonElement>(null);
  const unflipButton = useRef<HTMLButtonElement>(null);
  const turned = useRef(false);
  const [onlyMissing, setOnlyMissing] = useState(false);
  // A new key remounts the release lists, so none keeps offering a release that was just blocklisted; `pick` starts a movie's list at once.
  const [lists, setLists] = useState({ key: 0, pick: false });
  const root = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const fold = useRef<number>(0);

  useEffect(() => {
    const opener = document.activeElement;
    back.current?.focus({ preventScroll: true });
    return () => {
      window.clearTimeout(fold.current);
      if (opener instanceof HTMLElement && opener.isConnected)
        opener.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    stepFrom = null;
  }, []);

  // Focus follows the turn, but not on the first render, where it stays on Back.
  useEffect(() => {
    if (!turned.current) return;
    (flipped ? unflipButton : flipButton).current?.focus({
      preventScroll: true,
    });
  }, [flipped]);
  const turn = (on: boolean) => {
    turned.current = true;
    setFlipped(on);
  };
  useEscape(flipped, () => turn(false));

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

  const step = useCallback(
    (to: TitleSummary) => {
      stepFrom = to.id === neighbours.next?.id ? "next" : "prev";
      onStep?.(to);
    },
    [neighbours.next?.id, onStep],
  );
  const swipe = useStepping(neighbours, step, keys && !playing);
  const trailerKey = about.status === "ok" ? about.about.trailerKey : undefined;

  const t = load.status === "ok" ? load.title : null;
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

  const layer = {
    className: "ts",
    "data-enter": enter || undefined,
    "data-from": from ?? undefined,
    "data-flipped": flipped || undefined,
    ref: root,
    role: "main",
    ...swipe,
  } as const;
  const chrome = (
    <CardChrome
      api={api}
      back={back}
      onClose={onClose}
      neighbours={neighbours}
      onStep={step}
    />
  );

  if (!t) {
    return (
      <div
        {...layer}
        aria-label={
          load.status === "error" ? "Can't open this title" : "Loading"
        }
      >
        <div className="tc-scrim" aria-hidden="true" onClick={onClose} />
        {chrome}
        <div className="tc-card">
          <div className="tc-flip">
            <section className="tc-face tc-front">
              <div className="tc-cover">
                <span className="ts-poster">
                  {seed && (
                    <Art
                      src={api.imageUrl(seed.posterPath)}
                      title={seed.title}
                      year={seed.year}
                    />
                  )}
                </span>
              </div>
              <div className="tc-read">
                {seed && (
                  // What the list already knew, so the clicked poster has somewhere to land while the full title loads.
                  <>
                    <h1 id="ts-h1">{seed.title}</h1>
                    <p className="ts-facts">{metaOf(seed)}</p>
                    <div
                      className="ts-rates"
                      data-wait="true"
                      aria-hidden="true"
                    />
                    {seed.overview && (
                      <p className="ts-overview">{seed.overview}</p>
                    )}
                  </>
                )}
                {load.status !== "error" ? (
                  <div className="sk-stack" aria-busy="true">
                    <Say>Loading</Say>
                    {!seed && (
                      <div aria-hidden="true">
                        <Sk shape="head" width="min(420px, 90%)" />
                        <Sk shape="line" width={120} />
                        <Sk shape="line" width="min(560px, 100%)" />
                        <Sk shape="line" width="min(480px, 80%)" />
                      </div>
                    )}
                    <Sk
                      shape="row"
                      width="min(280px, 100%)"
                      style={{ height: 48 }}
                    />
                  </div>
                ) : (
                  <ErrorState
                    fit="inline"
                    action={{ label: "Try again", onClick: reload }}
                  >
                    {load.message}
                  </ErrorState>
                )}
              </div>
            </section>
          </div>
        </div>
      </div>
    );
  }

  const isSeries = t.kind === "series";
  const inLib = t.inLibrary;
  // An unadded series has nothing to grab yet: its episodes are listed once it is added.
  const hasBack = inLib || !isSeries;
  const retry = (h: HistoryEntry) =>
    run(h.id, () => api.retry(h.id), `Searching for “${t.title}” again.`);
  const monitored = t.monitored !== false;
  const movieHasFile = !isSeries && t.badge?.state === "downloaded";
  const movieSub = isSeries ? undefined : subs.get("");
  const searchNow = () =>
    run("search", () => api.searchNow(t.id), `Searching for “${t.title}” now.`);
  const searching = waitOf(t) === "searching";
  const backName = isSeries ? "Episodes" : "Releases";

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

  return (
    <div {...layer} aria-labelledby="ts-h1">
      <div className="tc-scrim" aria-hidden="true" onClick={onClose} />
      {chrome}

      <div className="tc-card">
        <div className="tc-flip">
          <section className="tc-face tc-front" inert={flipped || playing}>
            <div className="tc-cover">
              <span className="ts-poster">
                <Art
                  src={api.imageUrl(t.posterPath)}
                  title={t.title}
                  year={t.year}
                />
              </span>
              {trailerKey && (
                <button
                  ref={playButton}
                  type="button"
                  className="tc-play"
                  aria-label={`Play trailer: ${t.title}`}
                  onClick={() => setPlaying(true)}
                >
                  <IconPlay />
                  Play trailer
                </button>
              )}
            </div>

            <div className="tc-read">
              <h1 id="ts-h1">{t.title}</h1>
              <p className="ts-facts">
                {factsOf(t)}
                {inLib && !monitored && (
                  <span className="tag">Not monitored</span>
                )}
                {inLib && <Wait title={t} />}
                {movieSub && <SubBadge file={movieSub} />}
              </p>
              {movieSub && <SubtitleNote file={movieSub} />}
              <Ratings about={about} />
              {t.overview && <p className="ts-overview">{t.overview}</p>}
              {error && !flipped && <Notice tone="error">{error}</Notice>}

              <div className="ts-actions">
                {inLib ? (
                  <>
                    <button
                      ref={flipButton}
                      type="button"
                      className="btn-primary with-icon tc-turn"
                      onClick={() => turn(true)}
                    >
                      <IconFlip />
                      {backName}
                    </button>
                    <IconButton
                      label={
                        monitored
                          ? "Monitored. Stop monitoring this title"
                          : "Not monitored. Start monitoring this title"
                      }
                      pressed={monitored}
                      aria-disabled={busy === "monitor"}
                      onClick={() =>
                        run("monitor", () => api.setMonitored(t.id, !monitored))
                      }
                    >
                      <IconBookmark on={monitored} />
                    </IconButton>
                  </>
                ) : (
                  <AddBar
                    api={api}
                    profiles={profiles}
                    title={t}
                    onChanged={onChanged}
                    onToast={onToast}
                    onAdded={(added) => setLoad({ status: "ok", title: added })}
                  />
                )}
                {!inLib && hasBack && (
                  <button
                    ref={flipButton}
                    type="button"
                    className="btn-secondary with-icon tc-turn"
                    onClick={() => turn(true)}
                  >
                    <IconFlip />
                    Choose a release
                  </button>
                )}
                {notInterested.offered && !notInterested.hidden && (
                  <button
                    type="button"
                    className="tc-quiet"
                    aria-disabled={notInterested.busy}
                    onClick={notInterested.mark}
                  >
                    Not interested
                  </button>
                )}
              </div>
              {notInterested.hidden && (
                <Notice
                  tone="quiet"
                  action={{ label: "Undo", onClick: notInterested.undo }}
                >
                  You are not interested in this title, so Explore leaves it
                  out.
                </Notice>
              )}
              {notInterested.error && (
                <Notice tone="error">{notInterested.error}</Notice>
              )}
              {!hasBack && (
                <p className="ts-lone tc-note">
                  Seasons and episodes show up once the series is added.
                </p>
              )}
              <FactList about={about} />
              <AboutSections api={api} about={about} onOpen={onOpenTitle} />
            </div>
          </section>

          {hasBack && (
            <section
              className="tc-face tc-rear"
              inert={!flipped}
              aria-label={`${backName}: ${t.title}`}
            >
              <header className="tc-rear-head">
                <span className="tc-thumb" aria-hidden="true">
                  <Art src={api.imageUrl(t.posterPath)} title="" year={0} />
                </span>
                <p className="tc-rear-title" aria-hidden="true">
                  {t.title}
                </p>
                <button
                  ref={unflipButton}
                  type="button"
                  className="btn-secondary with-icon tc-unturn"
                  onClick={() => turn(false)}
                >
                  <IconFlip />
                  Details
                </button>
              </header>

              <div className="ts-body">
                {error && flipped && <Notice tone="error">{error}</Notice>}
                {inLib && (
                  <div className="ts-actions tc-tools">
                    <button
                      type="button"
                      className="btn-primary with-icon"
                      aria-disabled={busy === "search" || searching}
                      aria-busy={busy === "search"}
                      onClick={() =>
                        busy !== "search" && !searching && searchNow()
                      }
                    >
                      {busy === "search" ? <Sk shape="dot" /> : <IconSearch />}
                      Search now
                    </button>
                    <button
                      type="button"
                      className="btn-secondary"
                      aria-disabled={busy === "rescan"}
                      aria-busy={busy === "rescan"}
                      onClick={() =>
                        run(
                          "rescan",
                          () => api.rescanTitle(t.id),
                          (after) => titleRescanSummary(t, after),
                        )
                      }
                    >
                      {busy === "rescan" ? <Sk shape="dot" /> : "Rescan"}
                    </button>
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
                    {!isSeries && movieHasFile && (
                      <WrongFile
                        what={`“${t.title}”`}
                        shared={[]}
                        busy={busy === "wrong-movie"}
                        onChoose={(reSearch) => wrongFile(undefined, reSearch)}
                      />
                    )}
                  </div>
                )}

                {isSeries && chosen && (
                  <section className="ts-sec" aria-label="Episodes">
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
                              (e.state !== "downloaded" &&
                                e.state !== "unaired"),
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
                                  expanded && !closing
                                    ? closeRow()
                                    : openRow(e.id)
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
                                    api.setEpisodeMonitored(
                                      t.id,
                                      e.id,
                                      !e.monitored,
                                    ),
                                  )
                                }
                                wrong={
                                  e.state === "downloaded" && (
                                    <WrongFile
                                      what={`${codeOf(chosen.number, e.number)} ${e.name}`}
                                      shared={sharedWith(e, chosen)}
                                      busy={busy === `wrong-${e.id}`}
                                      onChoose={(reSearch) =>
                                        wrongFile(e, reSearch)
                                      }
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
                            (e) =>
                              e.state === "downloaded" || e.state === "unaired",
                          ) && (
                            <li className="ts-none">
                              Nothing is missing from this season.
                            </li>
                          )}
                      </ul>
                    </div>
                  </section>
                )}

                {isSeries && !chosen && (
                  <section className="ts-sec">
                    <Notice tone="quiet">
                      This series has no episodes listed yet.
                    </Notice>
                  </section>
                )}

                {!isSeries && (
                  <section className="ts-sec" aria-label="Releases">
                    <ReleaseList
                      key={lists.key}
                      api={api}
                      titleId={t.id}
                      titleName={t.title}
                      what={t.title}
                      hasFile={movieHasFile}
                      manual={!lists.pick}
                      onChanged={onChanged}
                      onToast={onToast}
                    />
                  </section>
                )}

                {inLib && (
                  <section className="ts-sec">
                    <Collapse
                      label="History"
                      aside={<ProgressLine title={t} />}
                    >
                      <HistoryList
                        entries={t.history ?? []}
                        retrying={busy}
                        onRetry={retry}
                        empty="Nothing has happened yet."
                      />
                    </Collapse>
                  </section>
                )}

                {inLib && (
                  <section className="ts-sec ts-remove">
                    <RemoveBlock
                      title={t}
                      busy={busy === "remove"}
                      onRemove={(deleteFiles) => remove(t, deleteFiles)}
                    />
                  </section>
                )}
              </div>
            </section>
          )}
        </div>

        {playing && trailerKey && (
          <TrailerScreen
            title={t.title}
            videoKey={trailerKey}
            opener={playButton}
            onClose={() => setPlaying(false)}
          />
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
