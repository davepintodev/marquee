import { useLayoutEffect, useRef } from "react";

// Layers that want Esc, the last one opened on top. One listener on the document serves them all: it runs after
// any control's own Esc handling (which stops the event) and before App's window listener, which leaves the page.
// Layout effects, not passive ones: a layer must leave the stack in the same commit that removes it from the DOM,
// or an Esc pressed before React gets round to passive effects is swallowed by a layer that is already gone.
const layers: { current: () => void }[] = [];

function onKeyDown(e: KeyboardEvent) {
  if (e.key !== "Escape" || layers.length === 0) return;
  e.stopPropagation();
  layers[layers.length - 1].current();
}

export function useEscape(active: boolean, close: () => void) {
  const latest = useRef(close);
  useLayoutEffect(() => {
    latest.current = close;
  });
  useLayoutEffect(() => {
    if (!active) return;
    layers.push(latest);
    if (layers.length === 1) document.addEventListener("keydown", onKeyDown);
    return () => {
      layers.splice(layers.indexOf(latest), 1);
      if (layers.length === 0)
        document.removeEventListener("keydown", onKeyDown);
    };
  }, [active]);
}
