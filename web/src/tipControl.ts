import type { KeyboardEvent, MouseEvent, PointerEvent } from "react";

const OPEN_MS = 400;
const SKIP_MS = 300;
const GRACE_MS = 150;
const PRESS_MS = 450;
const SLOP_PX = 10;

// One tip at a time across the app, and the skip-delay group they all share.
const group = { close: null as (() => void) | null, closedAt: -Infinity };

const warm = () => {
  const since = Date.now() - group.closedAt;
  return group.close !== null || (since >= 0 && since < SKIP_MS);
};

// A dialog that opens, or a layer that closes, moves focus itself; a tip popping there would take the next Esc.
let placedFocus = false;
if (typeof document !== "undefined") {
  const placed = () => (placedFocus = true);
  document.addEventListener("pointerdown", placed, true);
  document.addEventListener("click", placed, true);
  document.addEventListener(
    "keydown",
    (e) => (placedFocus = ["Enter", " ", "Escape"].includes(e.key)),
    true,
  );
}

const focusVisible = (el: Element) => {
  try {
    return el.matches(":focus-visible");
  } catch {
    return false;
  }
};

export function tipControl(setAnchor: (el: Element | null) => void) {
  let opening: number | undefined;
  let closing: number | undefined;
  let pressing: number | undefined;
  let unholding: number | undefined;
  let press = { pointer: "", x: 0, y: 0, held: false };
  // Chromium sends pointerenter with no move when a control mounts or slides under a resting pointer, such as the
  // step button of the next title page under the one just clicked; only a move means somebody is pointing at it.
  let entered = false;

  const clear = () => {
    window.clearTimeout(opening);
    window.clearTimeout(closing);
    window.clearTimeout(pressing);
  };
  const isOpen = () => group.close === close;
  const close = () => {
    clear();
    if (isOpen()) {
      group.close = null;
      group.closedAt = Date.now();
    }
    setAnchor(null);
  };
  const show = (el: Element) => {
    clear();
    if (!isOpen()) group.close?.();
    group.close = close;
    setAnchor(el);
  };
  const stay = () => window.clearTimeout(closing);
  const leaveSoon = () => {
    window.clearTimeout(opening);
    if (isOpen()) closing = window.setTimeout(close, GRACE_MS);
  };
  const released = () => {
    window.clearTimeout(pressing);
    // The click that ends a long press follows at once; a later one is somebody's own.
    const done = press;
    if (done.held)
      unholding = window.setTimeout(() => (done.held = false), 500);
  };

  return {
    close,
    stay,
    leaveSoon,
    dispose() {
      clear();
      window.clearTimeout(unholding);
      if (isOpen()) group.close = null;
    },
    pointerEnter(e: PointerEvent) {
      if (e.pointerType === "touch") return;
      stay();
      entered = !isOpen();
    },
    pointerLeave(e: PointerEvent) {
      if (e.pointerType === "touch") return;
      entered = false;
      window.clearTimeout(opening);
      if (!focusVisible(e.currentTarget)) leaveSoon();
    },
    pointerDown(e: PointerEvent, glyph: boolean) {
      const el = e.currentTarget;
      press = {
        pointer: e.pointerType,
        x: e.clientX,
        y: e.clientY,
        held: false,
      };
      entered = false;
      window.clearTimeout(opening);
      if (e.pointerType === "touch")
        pressing = window.setTimeout(() => {
          press.held = true;
          show(el);
        }, PRESS_MS);
      else if (!glyph) close();
    },
    pointerMove(e: PointerEvent) {
      if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > SLOP_PX)
        window.clearTimeout(pressing);
      if (!entered || e.pointerType === "touch") return;
      entered = false;
      const el = e.currentTarget;
      if (isOpen()) return;
      if (warm()) show(el);
      else opening = window.setTimeout(() => show(el), OPEN_MS);
    },
    released,
    contextMenu(e: MouseEvent) {
      if (press.pointer === "touch") e.preventDefault();
    },
    // True when the click ended a long press and so must not reach the control.
    click(e: MouseEvent, glyph: boolean, hosted = false) {
      if (press.held) {
        press.held = false;
        e.preventDefault();
        e.stopPropagation();
        return true;
      }
      // A mouse already sees a hosted glyph's tip on hover, so its click belongs to the host.
      if (hosted && press.pointer === "mouse") return false;
      // A glyph can sit inside a bigger control, which a tap on the glyph must not press.
      if (glyph) e.stopPropagation();
      if (!glyph || (isOpen() && press.pointer !== "mouse")) close();
      else show(e.currentTarget);
      return false;
    },
    focus(
      e: { target: EventTarget | null; currentTarget: EventTarget | null },
      at?: Element,
    ) {
      const el = e.target as Element;
      if (el !== e.currentTarget || placedFocus) return;
      if (focusVisible(el)) show(at ?? el);
    },
    // Before any Esc handling around the control, so the first Esc hides the tip and nothing else.
    keyDown(e: KeyboardEvent) {
      press = { pointer: "", x: 0, y: 0, held: false };
      if (e.key !== "Escape" || !isOpen()) return;
      e.preventDefault();
      e.stopPropagation();
      close();
      // A tip put away by Esc must not reopen at once for a pointer passing over its still-focused control.
      group.closedAt = -Infinity;
    },
  };
}
