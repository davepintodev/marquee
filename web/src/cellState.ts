import type { Badge, BadgeState } from "./api/types";
import type { Shape } from "./Dot";
import { inHours } from "./words";

const SHAPE: Record<BadgeState, Shape | null> = {
  downloaded: null,
  wanted: "ring",
  searching: "arc",
  downloading: "fill",
  caching: "cloud",
  stalled: "alert",
  not_found: "alert",
  partial_season: "alert",
  missing: "dashed",
};

export const shapeOf = (state: BadgeState) => SHAPE[state];

export function said(
  b: Badge,
  nextSearchAt?: string | null,
  now = new Date(),
): string {
  switch (b.state) {
    case "wanted":
      return "Wanted · waiting for its next search";
    case "downloading":
      return `Downloading · ${b.percent ?? 0}%`;
    case "caching":
      return `Caching on TorBox · ${b.percent ?? 0}%`;
    case "stalled":
      return "Stalled · no data for a while";
    case "not_found":
      if (!nextSearchAt) return "Not found · will search again";
      return `Not found · next try ${nextTry(nextSearchAt, now)}`;
    case "missing":
      return "Not monitored";
    default:
      return b.label;
  }
}

function nextTry(iso: string, now: Date) {
  const left = inHours(iso, now);
  return left === "moments" ? "shortly" : `in ${left}`;
}
