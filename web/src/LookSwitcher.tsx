import { useEffect, useState } from "react";
import { DEFAULT_LAYOUT, DEFAULT_SERIES } from "./look";
import "./look-switcher.css";

interface Row {
  attr: "flow" | "layout" | "series";
  label: string;
  fallback: string;
  options: { id: string; name: string }[];
}

// The fallback sets no attribute, so the page shows what a normal build shows.
const rows: Row[] = [
  {
    attr: "layout",
    label: "Layout",
    fallback: DEFAULT_LAYOUT,
    options: [
      { id: "timeline", name: "A timeline" },
      { id: "card", name: "B card" },
      { id: "tiles", name: "C tiles" },
      { id: "inline", name: "D inline" },
    ],
  },
  {
    attr: "series",
    label: "Series",
    fallback: DEFAULT_SERIES,
    options: [
      { id: "above", name: "1 above" },
      { id: "rows", name: "2 in rows" },
      { id: "summary", name: "3 summary" },
    ],
  },
  {
    attr: "flow",
    label: "State",
    fallback: "live",
    options: [
      { id: "live", name: "live" },
      { id: "searching", name: "searching" },
      { id: "chosen", name: "chosen" },
      { id: "caching", name: "caching" },
      { id: "downloading", name: "downloading" },
      { id: "done", name: "done" },
      { id: "not_found", name: "nothing found" },
      { id: "dry_run", name: "dry run" },
    ],
  },
];

const keyOf = (r: Row) => `marquee.look.${r.attr}`;

function saved(r: Row): string {
  try {
    const v = localStorage.getItem(keyOf(r));
    if (r.options.some((o) => o.id === v)) return v as string;
  } catch {
    // Storage blocked: start from the default.
  }
  return r.fallback;
}

function SwitchRow({ row }: { row: Row }) {
  const [pick, setPick] = useState(() => saved(row));

  useEffect(() => {
    if (pick === row.fallback)
      delete document.documentElement.dataset[row.attr];
    else document.documentElement.dataset[row.attr] = pick;
    try {
      localStorage.setItem(keyOf(row), pick);
    } catch {
      // Storage blocked: the pick lasts until reload.
    }
  }, [row, pick]);

  useEffect(
    () => () => {
      delete document.documentElement.dataset[row.attr];
    },
    [row],
  );

  return (
    <div className="look-sw-row" role="group" aria-label={`${row.label} look`}>
      <span className="look-sw-k">{row.label}</span>
      {row.options.map((o) => (
        <button
          key={o.id}
          type="button"
          aria-pressed={pick === o.id}
          onClick={() => setPick(o.id)}
        >
          {o.name}
        </button>
      ))}
    </div>
  );
}

export default function LookSwitcher() {
  const [open, setOpen] = useState(true);
  return (
    <div className="look-sw">
      <button
        type="button"
        className="look-sw-dev"
        aria-expanded={open}
        aria-label={open ? "Hide the look switcher" : "Show the look switcher"}
        onClick={() => setOpen(!open)}
      >
        dev
      </button>
      <div className="look-sw-rows" hidden={!open}>
        {rows.map((r) => (
          <SwitchRow key={r.attr} row={r} />
        ))}
      </div>
    </div>
  );
}
