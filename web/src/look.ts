import { useSyncExternalStore } from "react";

export const FORCED = [
  "searching",
  "chosen",
  "caching",
  "downloading",
  "done",
  "not_found",
  "dry_run",
] as const;
export type Forced = (typeof FORCED)[number];

export const LAYOUTS = ["timeline", "card", "tiles", "inline"] as const;
export type Layout = (typeof LAYOUTS)[number];

export const SERIES_MODES = ["above", "rows", "summary"] as const;
export type SeriesMode = (typeof SERIES_MODES)[number];

export const DEFAULT_LAYOUT: Layout = "timeline";
export const DEFAULT_SERIES: SeriesMode = "summary";

// The dev look switcher flips these data attributes on <html> while the page is open.
function subscribe(changed: () => void) {
  const watch = new MutationObserver(changed);
  watch.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-flow", "data-layout", "data-series"],
  });
  return () => watch.disconnect();
}

const useAttr = (name: "flow" | "layout" | "series") =>
  useSyncExternalStore(subscribe, () => document.documentElement.dataset[name]);

const one = <T extends string>(all: readonly T[], v: string | undefined) =>
  all.find((x) => x === v);

const dev = import.meta.env.VITE_LOOK_SWITCHER === "1";

// A normal build never reads the attributes: the check is replaced at build time and these hooks drop out.
export const useFlowForce: () => Forced | null = dev
  ? () => one(FORCED, useAttr("flow")) ?? null
  : () => null;

export const useFlowLayout: () => Layout = dev
  ? () => one(LAYOUTS, useAttr("layout")) ?? DEFAULT_LAYOUT
  : () => DEFAULT_LAYOUT;

export const useSeriesMode: () => SeriesMode = dev
  ? () => one(SERIES_MODES, useAttr("series")) ?? DEFAULT_SERIES
  : () => DEFAULT_SERIES;
