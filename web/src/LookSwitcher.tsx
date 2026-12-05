import { useEffect, useState } from "react";
import "./look-switcher.css";

const designs = [
  { id: "1", name: "Quiet" },
  { id: "2", name: "Square" },
  { id: "3", name: "Icons" },
  { id: "4", name: "Toolbar" },
  { id: "5", name: "Fold" },
];

const key = "marquee.look.actions";

function saved(): string {
  try {
    const v = localStorage.getItem(key);
    if (designs.some((d) => d.id === v)) return v as string;
  } catch {
    // Storage blocked: start from the default design.
  }
  return "1";
}

export default function LookSwitcher() {
  const [pick, setPick] = useState(saved);

  useEffect(() => {
    document.documentElement.dataset.actions = pick;
    try {
      localStorage.setItem(key, pick);
    } catch {
      // Storage blocked: the pick lasts until reload.
    }
  }, [pick]);

  useEffect(
    () => () => {
      delete document.documentElement.dataset.actions;
    },
    [],
  );

  const name = designs.find((d) => d.id === pick)?.name;

  return (
    <div className="look-sw" role="group" aria-label="Action row design">
      <span className="look-sw-dev" aria-hidden="true">
        dev
      </span>
      <span className="look-sw-k">Actions</span>
      {designs.map((d) => (
        <button
          key={d.id}
          type="button"
          aria-pressed={pick === d.id}
          aria-label={`${d.id} ${d.name}`}
          onClick={() => setPick(d.id)}
        >
          {d.id}
        </button>
      ))}
      <span className="look-sw-name" aria-live="polite">
        {name}
      </span>
    </div>
  );
}
