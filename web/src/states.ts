import type { BadgeState, TitleSummary } from "./api/types";

export type State =
  "downloaded" | "downloading" | "wanted" | "attention" | "missing";

export const STATE_WORD: Record<State, string> = {
  downloaded: "Downloaded",
  downloading: "Downloading",
  wanted: "Wanted",
  attention: "Needs attention",
  missing: "Not monitored",
};

export const STATES = Object.keys(STATE_WORD) as State[];

// "downloading" is absent: the badge also says so for a queued or paused title, which is still only wanted.
const GROUP: Record<Exclude<BadgeState, "downloading">, State> = {
  downloaded: "downloaded",
  wanted: "wanted",
  searching: "wanted",
  caching: "wanted",
  not_found: "attention",
  stalled: "attention",
  partial_season: "attention",
  missing: "missing",
};

// Null while a title marked as downloading cannot yet be told from a queued one.
export function stateOf(
  t: TitleSummary,
  moving: ReadonlySet<string> | null,
): State | null {
  if (moving?.has(t.id)) return "downloading";
  const badge = t.badge?.state;
  if (badge === "downloading") return moving ? "wanted" : null;
  return badge ? GROUP[badge] : null;
}

export function countStates(
  titles: TitleSummary[],
  moving: ReadonlySet<string> | null,
) {
  const counts = Object.fromEntries(STATES.map((s) => [s, 0])) as Record<
    State,
    number
  >;
  for (const t of titles) {
    const state = stateOf(t, moving);
    if (state) counts[state]++;
  }
  return counts;
}
