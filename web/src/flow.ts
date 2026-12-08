import type {
  Download,
  Episode,
  HistoryEntry,
  MovieFile,
  Title,
} from "./api/types";

// One movie, or one episode of a series, as the workflow reads it.
export interface FlowInput {
  state: Episode["state"] | "partial_season";
  percent?: number;
  monitored: boolean;
  nextSearchAt?: string | null;
  history: HistoryEntry[];
  file?: MovieFile;
  download?: Download | null;
  paused?: boolean;
}

export type StepKey = "search" | "release" | "download" | "library";
export type StepStatus =
  "done" | "now" | "live" | "todo" | "failed" | "skipped";

export type Phase =
  | "unmonitored"
  | "waiting"
  | "searching"
  | "not_found"
  | "queued"
  | "caching"
  | "downloading"
  | "stalled"
  | "checking"
  | "dry_run"
  | "done";

export interface Flow {
  phase: Phase;
  steps: { key: StepKey; label: string; status: StepStatus }[];
  // The release marquee chose, when it is known.
  release?: string;
  // The last search's own sentence, or the last failure's.
  last?: HistoryEntry;
}

export const STEPS: { key: StepKey; label: string }[] = [
  { key: "search", label: "Search" },
  { key: "release", label: "Release" },
  { key: "download", label: "Download" },
  { key: "library", label: "Library" },
];

const DECISIONS = new Set(["searched", "would_grab", "failed", "imported"]);

const latest = (history: HistoryEntry[]) =>
  history
    .filter((h) => DECISIONS.has(h.kind))
    .reduce<HistoryEntry | undefined>(
      (a, h) => (!a || h.at > a.at ? h : a),
      undefined,
    );

const WOULD_GRAB =
  /^Would grab (?:season pack )?(.+?)(?: for \d+ missing episodes)?(?: \(dry-run.*\))?\.?$/;

export function wouldGrabName(h: HistoryEntry) {
  return WOULD_GRAB.exec(h.message)?.[1] ?? h.message;
}

function steps(...status: StepStatus[]): Flow["steps"] {
  return STEPS.map((s, i) => ({ ...s, status: status[i] }));
}

export function flowOf(f: FlowInput): Flow {
  const last = latest(f.history);
  const dl = f.download ?? undefined;
  const release = dl?.releaseName ?? f.file?.release;

  if (f.state === "downloaded")
    return {
      phase: "done",
      steps: steps("done", "done", "done", "done"),
      release,
      last,
    };

  if (f.state === "caching" || f.state === "downloading") {
    if (dl?.state === "queued")
      return {
        phase: "queued",
        steps: steps("done", "now", "todo", "todo"),
        release,
      };
    if (dl?.state === "verifying" || dl?.state === "importing")
      return {
        phase: "checking",
        steps: steps("done", "done", "done", "live"),
        release,
      };
    return {
      phase: f.state,
      steps: steps("done", "done", "live", "todo"),
      release,
    };
  }

  if (f.state === "stalled")
    return {
      phase: "stalled",
      steps: steps("done", "done", "failed", "todo"),
      release,
      last,
    };

  if (!f.monitored || f.state === "missing")
    return {
      phase: "unmonitored",
      steps: steps("todo", "todo", "todo", "todo"),
      last,
    };

  if (f.state === "searching")
    return { phase: "searching", steps: steps("live", "todo", "todo", "todo") };

  if (last?.kind === "would_grab")
    return {
      phase: "dry_run",
      steps: steps("done", "done", "skipped", "todo"),
      release: wouldGrabName(last),
      last,
    };

  if (f.state === "not_found")
    return {
      phase: "not_found",
      steps: steps("failed", "todo", "todo", "todo"),
      last,
    };

  return {
    phase: "waiting",
    steps: steps("now", "todo", "todo", "todo"),
    last,
  };
}

export function movieInput(t: Title, download?: Download | null): FlowInput {
  return {
    state: t.badge?.state ?? "wanted",
    percent: t.badge?.percent,
    monitored: t.monitored !== false,
    nextSearchAt: t.nextSearchAt,
    history: t.history ?? [],
    file: t.file,
    download,
  };
}

const PENDING: Episode["state"][] = ["searching", "caching", "downloading"];

// The episode a series' workflow follows: the one marquee is working on, else the next one it wants.
export function focusEpisode(t: Title) {
  const all = t.seasons
    .filter((s) => s.number > 0)
    .flatMap((s) => s.episodes.map((e) => ({ season: s.number, episode: e })));
  return (
    all.find((x) => PENDING.includes(x.episode.state)) ??
    all.find((x) => x.episode.state === "stalled") ??
    all.find(
      (x) =>
        x.episode.monitored &&
        (x.episode.state === "wanted" || x.episode.state === "not_found"),
    ) ??
    null
  );
}

export function episodeInput(
  t: Title,
  e: Episode,
  download?: Download | null,
): FlowInput {
  return {
    state: e.state,
    percent: e.percent,
    monitored: e.monitored,
    nextSearchAt: e.nextSearchAt,
    history: (t.history ?? []).filter((h) => h.episode === e.id),
    download,
  };
}
