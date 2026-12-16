import { useEffect, useRef, type TouchEvent } from "react";
import type { TitleSummary } from "./api/types";
import type { Neighbours } from "./sequence";

// Where arrow keys and swipes belong to the control itself: a field's cursor, a season tab strip, the release list.
const OWN_ARROWS =
  "input, textarea, select, [contenteditable], [role=tablist], [role=listbox], [role=menu], [role=alertdialog], .ts-fold[data-open], .rl, .ts-cast";

const SWIPE_PX = 60;

function scrollsSideways(from: EventTarget, root: Element) {
  for (
    let el = from as Element | null;
    el && el !== root;
    el = el.parentElement
  )
    if (
      el.scrollWidth > el.clientWidth + 1 &&
      /auto|scroll/.test(getComputedStyle(el).overflowX)
    )
      return true;
  return false;
}

export function useStepping(
  { prev, next }: Neighbours,
  onStep: (title: TitleSummary) => void,
  active: boolean,
) {
  const latest = useRef({ prev, next, onStep });
  useEffect(() => {
    latest.current = { prev, next, onStep };
  });

  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        e.shiftKey
      )
        return;
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
      if (e.target instanceof Element && e.target.closest(OWN_ARROWS)) return;
      const to =
        e.key === "ArrowRight" ? latest.current.next : latest.current.prev;
      if (!to) return;
      e.preventDefault();
      latest.current.onStep(to);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active]);

  const from = useRef<{ x: number; y: number } | null>(null);
  return {
    onTouchStart(e: TouchEvent) {
      const t = e.touches[0];
      if (!active) {
        from.current = null;
        return;
      }
      const own = e.target instanceof Element && e.target.closest(OWN_ARROWS);
      from.current =
        e.touches.length === 1 &&
        t &&
        !own &&
        !scrollsSideways(e.target, e.currentTarget as Element)
          ? { x: t.clientX, y: t.clientY }
          : null;
    },
    onTouchEnd(e: TouchEvent) {
      const start = from.current;
      from.current = null;
      const t = e.changedTouches[0];
      if (!start || !t) return;
      const dx = t.clientX - start.x;
      const dy = t.clientY - start.y;
      if (Math.abs(dx) < SWIPE_PX || Math.abs(dx) < 1.5 * Math.abs(dy)) return;
      const to = dx < 0 ? latest.current.next : latest.current.prev;
      if (to) latest.current.onStep(to);
    },
    onTouchCancel() {
      from.current = null;
    },
  };
}
