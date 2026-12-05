import { useEffect, useState } from "react";
import "./look-switcher.css";

interface Row {
  attr: "releases";
  label: string;
  fallback: string;
  options: { id: string; name: string }[];
}

const rows: Row[] = [
  {
    attr: "releases",
    label: "Releases",
    fallback: "C",
    options: [
      { id: "A", name: "In More" },
      { id: "B", name: "Quiet line" },
      { id: "C", name: "In facts" },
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
    document.documentElement.dataset[row.attr] = pick;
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
          aria-label={`${o.id} ${o.name}`}
          onClick={() => setPick(o.id)}
        >
          {o.id}
        </button>
      ))}
      <span className="look-sw-name" aria-live="polite">
        {row.options.find((o) => o.id === pick)?.name}
      </span>
    </div>
  );
}

export default function LookSwitcher() {
  return (
    <div className="look-sw">
      <span className="look-sw-dev" aria-hidden="true">
        dev
      </span>
      <div className="look-sw-rows">
        {rows.map((r) => (
          <SwitchRow key={r.attr} row={r} />
        ))}
      </div>
    </div>
  );
}
