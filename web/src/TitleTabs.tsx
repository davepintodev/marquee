import { type KeyboardEvent, useRef } from "react";
import type { TitleTab } from "./route";

const LABELS: Record<TitleTab, string> = {
  overview: "Overview",
  releases: "Releases",
  episodes: "Episodes",
};

export const tabId = (tab: TitleTab) => `ts-tab-${tab}`;
export const panelId = (tab: TitleTab) => `ts-panel-${tab}`;

// Left and Right belong to the strip while a tab has focus (useStepping leaves any tablist alone), so they never step to another title.
export function TabStrip({
  tabs,
  active,
  onChoose,
}: {
  tabs: TitleTab[];
  active: TitleTab;
  onChoose: (tab: TitleTab) => void;
}) {
  const refs = useRef<Partial<Record<TitleTab, HTMLButtonElement | null>>>({});
  const onKey = (e: KeyboardEvent) => {
    const i = tabs.indexOf(active);
    const go =
      e.key === "ArrowRight"
        ? i + 1
        : e.key === "ArrowLeft"
          ? i - 1
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? tabs.length - 1
              : -1;
    if (go < 0 || go >= tabs.length) return;
    e.preventDefault();
    onChoose(tabs[go]);
    refs.current[tabs[go]]?.focus({ preventScroll: true });
  };
  return (
    <div
      className="ts-tabs"
      role="tablist"
      aria-label="Sections of this title"
      onKeyDown={onKey}
    >
      {tabs.map((tab) => (
        <button
          key={tab}
          ref={(el) => {
            refs.current[tab] = el;
          }}
          id={tabId(tab)}
          type="button"
          role="tab"
          className="ts-tabs-tab"
          aria-selected={tab === active}
          aria-controls={panelId(tab)}
          tabIndex={tab === active ? 0 : -1}
          onClick={() => onChoose(tab)}
        >
          {LABELS[tab]}
        </button>
      ))}
    </div>
  );
}
