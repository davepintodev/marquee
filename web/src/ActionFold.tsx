import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { IconMore } from "./icons";
import { useEscape } from "./useEscape";

// The title page's secondary actions. Only the "Fold" action-row design shows the toggle and
// folds them into a panel; every other design lays the panel out flat in the row, so the same
// controls exist once whatever the design.
export function ActionFold({ children }: { children: ReactNode }) {
  const panelId = useId();
  const root = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);

  useEscape(open, () => {
    setOpen(false);
    toggle.current?.focus();
  });

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (e.target instanceof Node && !root.current?.contains(e.target))
        setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  return (
    <div
      ref={root}
      className="ts-fold"
      data-open={open || undefined}
      onBlur={(e) => {
        if (
          open &&
          e.relatedTarget instanceof Node &&
          !root.current?.contains(e.relatedTarget)
        )
          setOpen(false);
      }}
    >
      <button
        ref={toggle}
        type="button"
        className="ib ts-act ts-fold-toggle"
        aria-label="More actions"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((o) => !o)}
      >
        <IconMore />
      </button>
      <div id={panelId} className="ts-fold-panel">
        {children}
      </div>
    </div>
  );
}
