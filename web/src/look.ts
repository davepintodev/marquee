import { useSyncExternalStore } from "react";

export type ReleasesLook = "A" | "B" | "C";

// The dev look switcher flips data-releases on <html> while the page is open.
function subscribe(changed: () => void) {
  const watch = new MutationObserver(changed);
  watch.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-releases"],
  });
  return () => watch.disconnect();
}

const read = () => document.documentElement.dataset.releases;

export function useReleasesLook(): ReleasesLook {
  const v = useSyncExternalStore(subscribe, read);
  return v === "A" || v === "B" ? v : "C";
}
