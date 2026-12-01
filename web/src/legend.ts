import type { BadgeState } from "./api/types";

export interface LegendEntry {
  swatch: BadgeState;
  name: string;
  says: string;
  torbox?: boolean;
}

export const LEGEND: LegendEntry[] = [
  { swatch: "wanted", name: "Wanted", says: "Waiting for its next search." },
  {
    swatch: "downloading",
    name: "Downloading or Searching",
    says: "Looking for a release, or downloading one.",
  },
  {
    swatch: "caching",
    name: "Caching",
    says: "TorBox is fetching a release it did not have, before marquee downloads it.",
    torbox: true,
  },
  {
    swatch: "stalled",
    name: "Stalled, Not found or Season partly missing",
    says: "Needs another try: a download stalled, nothing was found, or a season has gaps.",
  },
  {
    swatch: "missing",
    name: "Missing",
    says: "Not monitored and no file, so marquee is not looking for it.",
  },
];
