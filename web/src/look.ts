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

// The dev look switcher flips data-flow on <html> while the page is open.
function subscribe(changed: () => void) {
  const watch = new MutationObserver(changed);
  watch.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-flow"],
  });
  return () => watch.disconnect();
}

const read = () => document.documentElement.dataset.flow;

function useForcedFlow(): Forced | null {
  const v = useSyncExternalStore(subscribe, read);
  return FORCED.find((f) => f === v) ?? null;
}

// A normal build never forces a state: the check is replaced at build time and the hook drops out.
export const useFlowForce: () => Forced | null =
  import.meta.env.VITE_LOOK_SWITCHER === "1" ? useForcedFlow : () => null;
