import type {
  Download,
  Episode,
  HistoryEntry,
  MediaFile,
  Title,
} from "./api/types";

// One movie, or one episode of a series, as the workflow reads it.
export interface FlowInput {
  state: Episode["state"] | "partial_season";
  percent?: number;
  monitored: boolean;
  nextSearchAt?: string | null;
  history: HistoryEntry[];
  file?: MediaFile;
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

// A kept history entry may still use the older wording of the same sentence.
const WOULD_GRAB =
  /^Would (?:grab|download) (?:season pack )?(.+?)(?: for \d+ (?:missing )?episodes)?(?:\. Dry run is on, so nothing was| \(dry-run.*\))?\.?$/;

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
    history: historyOf(t, e.id),
    download,
  };
}

// A title's history grouped by episode once per answer: progress events copy the title but keep its
// history, so every row of every tick looks its entries up instead of filtering the whole list.
const byEpisode = new WeakMap<HistoryEntry[], Map<string, HistoryEntry[]>>();
const NO_HISTORY: HistoryEntry[] = [];
export function historyOf(t: Title, episode: string): HistoryEntry[] {
  const all = t.history;
  if (!all) return NO_HISTORY;
  let groups = byEpisode.get(all);
  if (!groups) {
    groups = new Map();
    for (const h of all) {
      if (!h.episode) continue;
      const list = groups.get(h.episode);
      if (list) list.push(h);
      else groups.set(h.episode, [h]);
    }
    byEpisode.set(all, groups);
  }
  return groups.get(episode) ?? NO_HISTORY;
}
