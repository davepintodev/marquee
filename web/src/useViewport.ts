import { useSyncExternalStore } from "react";

type Size = { width: number; height: number };

// Every screen that asks shares one resize listener, and a drag of the window edge is read at most once a
// frame instead of once per event.
let size: Size | null = null;
const readers = new Set<() => void>();
let frame = 0;

const read = (): Size => ({
  width: window.innerWidth,
  height: window.innerHeight,
});

function onResize() {
  if (frame) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    const next = read();
    if (size && next.width === size.width && next.height === size.height)
      return;
    size = next;
    readers.forEach((tell) => tell());
  });
}

function subscribe(tell: () => void) {
  if (readers.size === 0) {
    snapshot();
    window.addEventListener("resize", onResize);
  }
  readers.add(tell);
  return () => {
    readers.delete(tell);
    if (readers.size > 0) return;
    window.removeEventListener("resize", onResize);
    cancelAnimationFrame(frame);
    frame = 0;
    size = null;
  };
}

function snapshot(): Size {
  // Read before the first subscriber, and after the last one left, so a size is never one from long ago.
  if (readers.size === 0) {
    const now = read();
    if (!size || now.width !== size.width || now.height !== size.height)
      size = now;
  }
  return size!;
}

export function useViewport() {
  return useSyncExternalStore(subscribe, snapshot);
}
