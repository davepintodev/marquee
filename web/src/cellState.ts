import type { Badge, BadgeState } from "./api/types";
import type { Shape } from "./Dot";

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

export function said(b: Badge): string {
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
      return "Not found · will search again";
    case "missing":
      return "Not monitored";
    default:
      return b.label;
  }
}
