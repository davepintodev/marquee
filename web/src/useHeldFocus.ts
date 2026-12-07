import { useEffect, useLayoutEffect, useRef } from "react";

const keyOf = (el: Element | null) => (el as HTMLElement | null)?.dataset?.hold;

// Pausing or resuming can swap the pressed button for its opposite, move the whole card to another list or
// fold its row away. Called on the press, this puts focus on whatever then carries the same data-hold (or,
// failing that, `behind`), until the user goes elsewhere.
export function useHeldFocus() {
  const held = useRef<string[]>([]);
  useEffect(() => {
    const release = () => (held.current = []);
    const moved = (e: FocusEvent) => {
      if (!held.current.includes(keyOf(e.target as Element) ?? "")) release();
    };
    document.addEventListener("focusin", moved);
    document.addEventListener("pointerdown", release);
    return () => {
      document.removeEventListener("focusin", moved);
      document.removeEventListener("pointerdown", release);
    };
  }, []);
  useLayoutEffect(() => {
    if (document.activeElement !== document.body) return;
    for (const key of held.current) {
      const next = document.querySelector<HTMLElement>(
        `[data-hold="${CSS.escape(key)}"]`,
      );
      if (next) return next.focus({ preventScroll: true });
    }
  });
  return (behind: string) => {
    const own = keyOf(document.activeElement);
    held.current = own ? [own, behind] : [];
  };
}
