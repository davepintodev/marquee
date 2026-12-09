// One "slot" per file position, so a movie's file and an episode's are drawn and handled by the same code.
import { type KeyboardEvent, useEffect, useRef } from "react";
import type { Api } from "./api/client";
import type {
  Download,
  Episode,
  MediaFile,
  Season,
  SubtitleFile,
  Title,
  TitleSummary,
} from "./api/types";
import { Dot, type Shape } from "./Dot";
import { codeOf, countsOf, seasonName } from "./episodes";
import {
  episodeInput,
  flowOf,
  movieInput,
  type Flow,
  type FlowInput,
} from "./flow";
import {
  IconBookmark,
  IconButton,
  IconCaptions,
  IconCheck,
  IconFilter,
  IconRetry,
  IconSearch,
} from "./icons";
import { ReleaseList } from "./ReleaseList";
import { Sk } from "./Skeleton";
import { fileMarks, marksOf } from "./Marks";
import { SubtitleNote, subtitleWord, type SubtitleMap } from "./Subtitles";
import { Tip } from "./Tip";
import { rowFlow, Track } from "./Workflow";
import { WrongFile } from "./WrongFile";
import "./files.css";
import { bytesOf, inHours, leftOf, rateOf, sizeOf } from "./words";

export interface Slot {
  // "" for a movie's one file, else the episode id.
  id: string;
  episode?: Episode;
  season?: number;
  code?: string;
  state: Episode["state"] | "partial_season";
  percent?: number;
  monitored: boolean;
  nextSearchAt?: string | null;
  file?: MediaFile;
  sub?: SubtitleFile;
  shared: string[];
  // The release marquee would have grabbed, when dry run stopped it.
  wouldGrab?: string;
}

export interface FileProps {
  api: Api;
  title: Title;
  subs: SubtitleMap;
  downloads: Download[];
  busy: string | null;
  open: string | null;
  closing: boolean;
  onOpen: (id: string) => void;
  onClose: () => void;
  seasons: Season[];
  season: Season | undefined;
  onSeason: (n: number) => void;
  onlyMissing: boolean;
  setOnlyMissing: (v: boolean) => void;
  onSeasonMonitor: (on: boolean) => void;
  onMonitor: (e: Episode) => void;
  onSearch: (e: Episode) => void;
  onWrong: (e: Episode | undefined, reSearch: boolean) => void;
  onTryAnother: (downloadId: string) => void;
  listsKey: number;
  onChanged: (title: TitleSummary) => void;
  onToast: (text: string) => void;
}

function wouldGrabOf(input: FlowInput) {
  const flow = flowOf(input);
  return flow.phase === "dry_run" ? flow.release : undefined;
}

export function slotsOf(p: FileProps): Slot[] {
  const t = p.title;
  if (t.kind === "movie")
    return [
      {
        id: "",
        state: t.inLibrary ? (t.badge?.state ?? "wanted") : "missing",
        percent: t.badge?.percent,
        monitored: t.monitored !== false,
        nextSearchAt: t.nextSearchAt,
        file: t.file,
        sub: p.subs.get(""),
        shared: [],
        wouldGrab: wouldGrabOf(movieInput(t)),
      },
    ];
  const s = p.season;
  if (!s) return [];
  return s.episodes.map((e) => ({
    id: e.id,
    episode: e,
    season: s.number,
    code: codeOf(s.number, e.number),
    state: e.state,
    percent: e.percent,
    monitored: e.monitored,
    nextSearchAt: e.nextSearchAt,
    file: e.file,
    sub: e.state === "downloaded" ? p.subs.get(e.id) : undefined,
    wouldGrab: wouldGrabOf(episodeInput(t, e)),
    shared: (e.sharedEpisodes ?? [])
      .filter((id) => id !== e.id)
      .map((id) => s.episodes.find((x) => x.id === id))
      .filter((x): x is Episode => !!x)
      .map((x) => `${codeOf(s.number, x.number)} ${x.name}`),
  }));
}

export const isMissing = (state: Slot["state"]) =>
  state !== "downloaded" && state !== "unaired";

export const shown = (p: FileProps, slots: Slot[]) =>
  p.onlyMissing ? slots.filter((s) => isMissing(s.state)) : slots;

export const inFlight = (s: Slot) =>
  s.state === "downloading" || s.state === "caching" || s.state === "stalled";

export const nameOf = (p: FileProps, s: Slot) =>
  s.episode ? `${s.code} ${s.episode.name}` : p.title.title;

export const spokenOf = (f: MediaFile) =>
  [...marksOf(fileMarks(f)).map((m) => m.word), bytesOf(f.sizeBytes)].join(
    ", ",
  );

const airDate = (iso: string) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });

const nextWord = (iso: string) => {
  const left = inHours(iso);
  return left === "moments" ? "shortly" : `in ${left}`;
};

// The state in words, short enough for a row. Null when the file's spec already says it.
export function headOf(s: Slot, paused: boolean): string | null {
  const pct = s.percent ?? 0;
  if (s.wouldGrab) return "Dry run: nothing downloaded";
  switch (s.state) {
    case "downloaded":
      return null;
    case "downloading":
      return paused ? `Paused at ${pct}%` : `Downloading ${pct}%`;
    case "caching":
      return `Fetching on TorBox ${pct}%`;
    case "stalled":
      return `Stuck at ${pct}%`;
    case "searching":
      return "Searching now";
    case "not_found":
      return "Nothing found";
    case "unaired":
      return s.episode ? `Airs ${airDate(s.episode.airDate)}` : "Not out yet";
    case "missing":
      return "Not in the library";
    default:
      return s.monitored ? "Wanted" : "Not monitored";
  }
}

export const dateOf = (s: Slot) =>
  s.episode ? airDate(s.episode.airDate) : "";

export function waitingOf(s: Slot) {
  if (s.state === "stalled") return "No data from this release";
  if (s.wouldGrab) return `Would download ${s.wouldGrab}`;
  if (!s.nextSearchAt || !s.monitored) return null;
  if (s.state === "wanted") return `Next search ${nextWord(s.nextSearchAt)}`;
  if (s.state === "not_found") return `Next try ${nextWord(s.nextSearchAt)}`;
  return null;
}

const GLYPH: Record<Slot["state"], [Shape, string] | null> = {
  downloaded: null,
  wanted: ["ring", "wanted"],
  searching: ["arc", "downloading"],
  downloading: ["fill", "downloading"],
  caching: ["cloud", "downloading"],
  stalled: ["alert", "attention"],
  not_found: ["alert", "attention"],
  partial_season: ["alert", "attention"],
  missing: ["dashed", "wanted"],
  unaired: ["dashed", "wanted"],
};

// On disk is the library filter's tick, in the text's colour.
export function Glyph({ slot: s, paused }: { slot: Slot; paused: boolean }) {
  let g = GLYPH[s.state];
  if (g && !s.monitored && (s.state === "wanted" || s.state === "not_found"))
    g = ["dashed", "wanted"];
  if (!g)
    return (
      <span className="fr-glyph">
        <span className="state-glyph" data-state="downloaded">
          <IconCheck />
        </span>
      </span>
    );
  const still = s.state === "downloading" && paused;
  return (
    <span className="fr-glyph">
      <span className="state-glyph" data-state={still ? "wanted" : g[1]}>
        <Dot
          shape={g[0]}
          percent={g[0] === "fill" ? (s.percent ?? 0) : undefined}
        />
      </span>
    </span>
  );
}

export function SubsGlyph({ file }: { file?: SubtitleFile }) {
  if (!file) return null;
  const said = `Subtitles ${subtitleWord(file)}`;
  return (
    <Tip
      lead={file.reason ? said : undefined}
      text={file.reason || said}
      detail={!!file.reason}
      glyph
    >
      <button
        type="button"
        className="fr-subs"
        data-sub={file.state}
        aria-label={said}
      >
        <IconCaptions />
      </button>
    </Tip>
  );
}

export function Bar({ slot: s, paused }: { slot: Slot; paused: boolean }) {
  if (!inFlight(s) || s.state === "stalled") return null;
  const pct = Math.min(100, s.percent ?? 0);
  return (
    <div
      className="fr-bar"
      data-paused={paused || undefined}
      role="progressbar"
      aria-label="Download"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct}
    >
      <i style={{ transform: `scaleX(${pct / 100})` }} />
    </div>
  );
}

const SAID: Record<Flow["phase"], string> = {
  unmonitored: "Not monitored",
  waiting: "Queued for search",
  searching: "Searching",
  not_found: "Nothing found",
  queued: "Release chosen",
  caching: "Fetching on TorBox",
  downloading: "Downloading",
  stalled: "Stuck",
  checking: "Checking the file",
  dry_run: "Dry run: nothing downloaded",
  done: "Added to library",
};

const STALL_NOTE =
  "No data for a minute. If it stays stuck, the next release is tried.";

// The queue knows the bytes, the speed and the release; the title only knows the percentage.
export function Flight({
  p,
  slot: s,
  live: { flow, input },
}: {
  p: FileProps;
  slot: Slot;
  live: ReturnType<typeof rowFlow>;
}) {
  const dl = input.download;
  const paused = !!input.paused;
  const stalled = s.state === "stalled" ? dl : null;
  const left = dl && !paused && leftOf(dl);
  const facts =
    dl && dl.bytesTotal > 0
      ? [
          sizeOf(dl.bytesDone, dl.bytesTotal),
          dl.bytesPerSecond > 0 && !paused && rateOf(dl.bytesPerSecond),
          left,
        ]
          .filter(Boolean)
          .join(" · ")
      : null;
  return (
    <section
      className="fr-flight wkf"
      aria-label={`Progress of ${nameOf(p, s)}`}
    >
      <p className="sr" aria-live="polite">
        {flow.phase === "downloading" && paused ? "Paused" : SAID[flow.phase]}
      </p>
      <Track
        flow={flow}
        input={input}
        now={new Date()}
        note={stalled ? STALL_NOTE : undefined}
      />
      {(facts || stalled) && (
        <div className="fr-facts">
          {facts && <p className="fr-num">{facts}</p>}
          {stalled && (
            <IconButton
              label="Try another"
              quiet
              className="fr-ib fr-retry"
              aria-disabled={p.busy === "cancel"}
              onClick={() => p.busy !== "cancel" && p.onTryAnother(stalled.id)}
            >
              <IconRetry />
            </IconButton>
          )}
        </div>
      )}
      {flow.release && <p className="fr-release">{flow.release}</p>}
    </section>
  );
}

export function FileNames({ file, sub }: Pick<Slot, "file" | "sub">) {
  if (!file && !sub?.reason) return null;
  return (
    <div className="fr-names">
      {file && <p>{file.name}</p>}
      {file?.release && <p className="fr-release">{file.release}</p>}
      {sub && <SubtitleNote file={sub} />}
    </div>
  );
}

export function Releases({
  p,
  slot: s,
  onRanked,
}: {
  p: FileProps;
  slot: Slot;
  onRanked: (release: string) => void;
}) {
  if (s.state === "unaired") return null;
  return (
    <div className="fr-releases">
      <ReleaseList
        key={`${p.listsKey}/${s.id}`}
        api={p.api}
        titleId={p.title.id}
        titleName={p.title.title}
        episodeId={s.episode?.id}
        what={
          s.episode
            ? `${seasonName(s.season!)} · ${s.episode.name}`
            : p.title.title
        }
        hasFile={!!s.file || s.state === "downloaded"}
        onDisk={s.file?.release}
        onRanked={onRanked}
        // A look at a running download should not cost an AIOStreams search.
        manual={inFlight(s)}
        onChanged={p.onChanged}
        onToast={p.onToast}
      />
    </div>
  );
}

export function Wrong({ p, slot: s }: { p: FileProps; slot: Slot }) {
  if (s.state !== "downloaded") return null;
  return (
    <WrongFile
      key={s.id}
      what={s.episode ? nameOf(p, s) : `“${p.title.title}”`}
      shared={s.shared}
      busy={p.busy === `wrong-${s.episode?.id ?? "movie"}`}
      onChoose={(reSearch) => p.onWrong(s.episode, reSearch)}
    />
  );
}

export function SearchNow({ p, slot: s }: { p: FileProps; slot: Slot }) {
  const e = s.episode;
  if (!e || !["wanted", "not_found", "searching"].includes(s.state))
    return null;
  const spinning = p.busy === `now-${e.id}` || s.state === "searching";
  return (
    <IconButton
      label="Search now"
      name={`Search now for ${e.name}`}
      quiet
      className="fr-ib"
      aria-disabled={spinning}
      onClick={() => !spinning && p.onSearch(e)}
    >
      {spinning ? <Sk shape="dot" /> : <IconSearch />}
    </IconButton>
  );
}

export function Monitor({ p, slot: s }: { p: FileProps; slot: Slot }) {
  const e = s.episode;
  if (!e) return null;
  return (
    <IconButton
      label={e.monitored ? "Monitored · stop monitoring" : "Monitor"}
      name={`Monitor ${e.name}`}
      pressed={e.monitored}
      quiet
      className="fr-ib fr-mon"
      aria-disabled={p.busy === e.id}
      onClick={() => p.busy !== e.id && p.onMonitor(e)}
    >
      <IconBookmark on={e.monitored} />
    </IconButton>
  );
}

export const SEASON_PANEL = "fr-season-panel";
export const tabId = (season: number) => `fr-tab-${season}`;

export function SeasonNav({ p }: { p: FileProps }) {
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const chosen = p.season?.number;
  useEffect(() => {
    const el = tabs.current[p.seasons.findIndex((s) => s.number === chosen)];
    const strip = el?.parentElement;
    if (el && strip)
      strip.scrollLeft =
        el.offsetLeft - strip.clientWidth / 2 + el.offsetWidth / 2;
  }, [chosen, p.seasons]);
  const onKey = (ev: KeyboardEvent) => {
    const i = p.seasons.findIndex((s) => s.number === chosen);
    const go =
      ev.key === "ArrowRight"
        ? i + 1
        : ev.key === "ArrowLeft"
          ? i - 1
          : ev.key === "Home"
            ? 0
            : ev.key === "End"
              ? p.seasons.length - 1
              : -1;
    if (go < 0 || go >= p.seasons.length) return;
    ev.preventDefault();
    p.onSeason(p.seasons[go].number);
    tabs.current[go]?.focus({ preventScroll: true });
  };
  const s = p.season;
  if (!s) return null;
  const c = countsOf(s);
  const on = s.episodes.filter((e) => e.monitored).length;
  const all = on === s.episodes.length;
  const next = s.episodes
    .filter(
      (e) => e.monitored && (e.state === "wanted" || e.state === "not_found"),
    )
    .map((e) => e.nextSearchAt)
    .filter((x): x is string => !!x)
    .sort()[0];
  const left = next && inHours(next);
  const busy = p.busy === `season-${s.number}`;
  return (
    <div className="fr-seasons">
      <h2 className="sr">{seasonName(s.number)}</h2>
      <div
        className="fr-tabs"
        role="tablist"
        aria-label="Seasons"
        onKeyDown={onKey}
      >
        {p.seasons.map((x, i) => {
          const n = countsOf(x);
          const aired = n.total - n.unaired;
          const sel = x.number === chosen;
          return (
            <button
              key={x.number}
              ref={(el) => {
                tabs.current[i] = el;
              }}
              id={tabId(x.number)}
              type="button"
              role="tab"
              className="fr-tab"
              aria-selected={sel}
              aria-controls={sel ? SEASON_PANEL : undefined}
              tabIndex={sel ? 0 : -1}
              aria-label={`${x.number === 0 ? "SP" : `S${x.number}`}, ${seasonName(x.number).toLowerCase()}, ${n.downloaded} of ${aired} downloaded`}
              onClick={() => p.onSeason(x.number)}
            >
              {x.number === 0 ? "SP" : `S${x.number}`}
            </button>
          );
        })}
      </div>
      <p className="fr-sum">
        {c.downloaded < c.total - c.unaired && (
          <b>{`${c.downloaded} of ${c.total - c.unaired}`}</b>
        )}
        {left && (
          <span>
            {" "}
            · next search {left === "moments" ? "shortly" : `in ${left}`}
          </span>
        )}
      </p>
      <div className="fr-tools">
        <IconButton
          label="Only episodes not downloaded"
          pressed={p.onlyMissing}
          quiet
          className="fr-ib"
          onClick={() => p.setOnlyMissing(!p.onlyMissing)}
        >
          <IconFilter />
        </IconButton>
        <IconButton
          label={
            all
              ? "Monitoring the season · stop"
              : on === 0
                ? "Monitor the season"
                : `Monitoring ${on} of ${s.episodes.length} · monitor all`
          }
          name="Monitor season"
          pressed={all}
          quiet
          className="fr-ib fr-mon"
          aria-disabled={busy}
          onClick={() => !busy && p.onSeasonMonitor(!all)}
        >
          <IconBookmark on={on > 0} />
        </IconButton>
      </div>
    </div>
  );
}

export function Empty({ p, slots }: { p: FileProps; slots: Slot[] }) {
  if (p.title.kind !== "series") return null;
  if (!p.season)
    return <p className="fr-none">This series has no episodes listed yet.</p>;
  return slots.length === 0 && p.onlyMissing ? (
    <p className="fr-none">Every episode is downloaded.</p>
  ) : null;
}
