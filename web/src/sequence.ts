import type { TitleSummary } from "./api/types";

// The lists titles were opened from, kept in memory and named from the history entry, so a reload or a typed address finds none.
const kept = new Map<string, TitleSummary[]>();
const MAX_KEPT = 30;
let counter = 0;

export function keepSequence(list: TitleSummary[]): string {
  const token = String(++counter);
  kept.set(token, list);
  if (kept.size > MAX_KEPT) kept.delete(kept.keys().next().value!);
  return token;
}

export function sequenceOf(state: unknown): TitleSummary[] | null {
  const token = (state as { sequence?: unknown } | null)?.sequence;
  return typeof token === "string" ? (kept.get(token) ?? null) : null;
}

export interface Neighbours {
  prev?: TitleSummary;
  next?: TitleSummary;
}

export function neighboursOf(
  list: TitleSummary[] | null,
  id: string,
): Neighbours {
  const at = list?.findIndex((t) => t.id === id) ?? -1;
  if (!list || at < 0) return {};
  return { prev: list[at - 1], next: list[at + 1] };
}
