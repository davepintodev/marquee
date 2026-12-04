import type { TitleSummary } from "./api/types";

// The lists titles were opened from, kept in memory and named from the history entry, so a reload or a typed address finds none.
const kept = new Map<string, { list: TitleSummary[]; scope?: string }>();
const MAX_KEPT = 30;
let counter = 0;

// `scope` names the list's container on screen (data-list), for finding the same title again in the list it was opened from.
export function keepSequence(list: TitleSummary[], scope?: string): string {
  const token = String(++counter);
  kept.set(token, { list, scope });
  if (kept.size > MAX_KEPT) kept.delete(kept.keys().next().value!);
  return token;
}

function keptOf(state: unknown) {
  const token = (state as { sequence?: unknown } | null)?.sequence;
  return typeof token === "string" ? kept.get(token) : undefined;
}

export const sequenceOf = (state: unknown) => keptOf(state)?.list ?? null;
export const scopeOf = (state: unknown) => keptOf(state)?.scope;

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
