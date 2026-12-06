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

// The dev look switcher flips this data attribute on <html> while the page is open.
function subscribe(changed: () => void) {
  const watch = new MutationObserver(changed);
  watch.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-flow"],
  });
  return () => watch.disconnect();
}

const useAttr = () =>
  useSyncExternalStore(subscribe, () => document.documentElement.dataset.flow);

const one = <T extends string>(all: readonly T[], v: string | undefined) =>
  all.find((x) => x === v);

const dev = import.meta.env.VITE_LOOK_SWITCHER === "1";

// A normal build never reads the attribute: the check is replaced at build time and the hook drops out.
export const useFlowForce: () => Forced | null = dev
  ? () => one(FORCED, useAttr()) ?? null
  : () => null;
