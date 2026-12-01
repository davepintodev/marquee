import { useEffect, useId, useRef, useState } from "react";
import { LEGEND } from "./legend";
import { useEscape } from "./useEscape";

export function Legend({ torbox }: { torbox: boolean }) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<number | null>(null);
  const entries = LEGEND.filter((e) => !e.torbox || torbox);
  const show = (i: number) => setOpen(i);
  const hide = (i: number) => setOpen((o) => (o === i ? null : o));

  useEscape(open !== null, () => setOpen(null));

  // A tap on a phone may not move focus, so a tap outside is what closes the tooltip there.
  useEffect(() => {
    if (open === null) return;
    const away = (e: PointerEvent) => {
      if (!(e.target instanceof Node && root.current?.contains(e.target)))
        setOpen(null);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  return (
    <div
      ref={root}
      className="legend"
      role="group"
      aria-label="What the bar colours mean"
    >
      {entries.map((e, i) => (
        <span key={e.swatch} className="legend-item">
          <button
            type="button"
            className="legend-btn"
            aria-label={e.name}
            aria-describedby={`${id}-${i}-says`}
            onPointerEnter={(ev) => ev.pointerType === "mouse" && show(i)}
            onPointerLeave={(ev) => ev.pointerType === "mouse" && hide(i)}
            onFocus={() => show(i)}
            onBlur={() => hide(i)}
            onClick={() => show(i)}
          >
            <span className="swatch" data-state={e.swatch} aria-hidden="true">
              <i />
            </span>
          </button>
          <span role="tooltip" className="legend-tip" hidden={open !== i}>
            <b>{e.name}</b>
            <span id={`${id}-${i}-says`}>{e.says}</span>
          </span>
        </span>
      ))}
    </div>
  );
}
