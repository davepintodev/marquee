import { useEffect, useRef, useState } from "react";

interface Options {
  items: string[];
  onChange: (items: string[]) => void;
  announce: (message: string) => void;
  noun: string;
}

const EARLIER = new Set(["ArrowUp", "ArrowLeft"]);
const LATER = new Set(["ArrowDown", "ArrowRight"]);

// One way to reorder for mouse, touch and keyboard: a handle that is dragged with the pointer or moved with the arrow keys.
export function useSortable({ items, onChange, announce, noun }: Options) {
  const [dragging, setDragging] = useState<string | null>(null);
  const rows = useRef(new Map<string, HTMLElement>());
  const handles = useRef(new Map<string, HTMLElement>());
  const latest = useRef(items);
  const refocus = useRef<string | null>(null);
  useEffect(() => {
    latest.current = items;
  });
  useEffect(() => {
    const item = refocus.current;
    if (!item) return;
    refocus.current = null;
    const h = handles.current.get(item);
    if (h && document.activeElement !== h) h.focus();
  });

  const moveTo = (item: string, to: number) => {
    const list = latest.current;
    const from = list.indexOf(item);
    if (from < 0 || to < 0 || to >= list.length || to === from) return false;
    const next = [...list];
    next.splice(from, 1);
    next.splice(to, 0, item);
    latest.current = next;
    onChange(next);
    return true;
  };

  const said = (item: string) =>
    announce(
      `${item} moved to ${noun} ${latest.current.indexOf(item) + 1} of ${latest.current.length}.`,
    );

  const step = (item: string, key: string) => {
    const at = latest.current.indexOf(item);
    let to: number;
    if (EARLIER.has(key)) to = at - 1;
    else if (LATER.has(key)) to = at + 1;
    else if (key === "Home") to = 0;
    else if (key === "End") to = latest.current.length - 1;
    else return false;
    if (moveTo(item, to)) {
      refocus.current = item;
      said(item);
    }
    return true;
  };

  const targetAt = (x: number, y: number, item: string) => {
    let best: string | null = null;
    let bestDist = Infinity;
    for (const other of latest.current) {
      const el = rows.current.get(other);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom)
        return other;
      const dx = Math.max(r.left - x, 0, x - r.right);
      const dy = Math.max(r.top - y, 0, y - r.bottom);
      const d = dx * dx + dy * dy;
      if (d < bestDist) {
        bestDist = d;
        best = other;
      }
    }
    return best ?? item;
  };

  const handle = (item: string) => ({
    ref: (el: HTMLElement | null) => {
      if (el) handles.current.set(item, el);
      else handles.current.delete(item);
    },
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey) return;
      if (!step(item, e.key)) return;
      e.preventDefault();
      e.stopPropagation();
    },
    onPointerDown: (e: React.PointerEvent) => {
      if (e.button !== 0 || latest.current.length < 2) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture?.(e.pointerId);
      (e.currentTarget as HTMLElement).focus();
      setDragging(item);
    },
    onPointerMove: (e: React.PointerEvent) => {
      if (dragging !== item) return;
      const over = targetAt(e.clientX, e.clientY, item);
      if (over !== item) moveTo(item, latest.current.indexOf(over));
    },
    onPointerUp: () => {
      if (dragging !== item) return;
      setDragging(null);
      said(item);
    },
    onPointerCancel: () => setDragging(null),
  });

  const row = (item: string) => ({
    ref: (el: HTMLElement | null) => {
      if (el) rows.current.set(item, el);
      else rows.current.delete(item);
    },
    "data-dragging": dragging === item || undefined,
    onKeyDown: (e: React.KeyboardEvent) => {
      if (!e.altKey || !(EARLIER.has(e.key) || LATER.has(e.key))) return;
      if (step(item, e.key)) e.preventDefault();
    },
  });

  return { handle, row, dragging };
}
