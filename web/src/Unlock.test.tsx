// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Unlock } from "./Unlock";

const show = () =>
  render(
    <Unlock rejected={false} attempt={0} phase="ask" onSubmit={() => {}} />,
  );

const wall = () => document.querySelector<HTMLElement>(".uwall")!;
const tiles = () => [...document.querySelectorAll<HTMLElement>(".utile")];
const slot = () => document.querySelector<HTMLElement>(".uslot")!;
const nudgeLine = () => screen.queryByText("Unlock to continue.");

const px = (el: HTMLElement, p: "left" | "top" | "width" | "height") =>
  parseFloat(el.style[p]);
const box = (el: HTMLElement) => ({
  x: px(el, "left"),
  y: px(el, "top"),
  w: px(el, "width"),
  h: px(el, "height"),
});

function setViewport(width: number, height: number) {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: width,
  });
  Object.defineProperty(window, "innerHeight", {
    configurable: true,
    value: height,
  });
}

function noReducedMotion() {
  vi.stubGlobal("matchMedia", (q: string) => ({
    matches: false,
    media: q,
    addEventListener() {},
    removeEventListener() {},
  }));
}

beforeEach(() => {
  setViewport(1280, 800);
  noReducedMotion();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("the line goes away after three seconds", () => {
  vi.useFakeTimers();
  show();
  fireEvent.click(tiles()[0]);
  expect(nudgeLine()).toBeTruthy();
  act(() => void vi.advanceTimersByTime(2900));
  expect(nudgeLine()).toBeTruthy();
  act(() => void vi.advanceTimersByTime(200));
  expect(nudgeLine()).toBeNull();
});

test("a second click restarts the three seconds", () => {
  vi.useFakeTimers();
  show();
  fireEvent.click(tiles()[0]);
  act(() => void vi.advanceTimersByTime(2000));
  fireEvent.click(tiles()[0]);
  act(() => void vi.advanceTimersByTime(2000));
  expect(nudgeLine()).toBeTruthy();
  act(() => void vi.advanceTimersByTime(1100));
  expect(nudgeLine()).toBeNull();
});

test.each([
  [1280, 800],
  [390, 844],
  [320, 568],
])(
  "at %i×%i the tiles and the form's slot cover the wall area, and the form stays on screen",
  (width, height) => {
    setViewport(width, height);
    show();
    const hit = new Uint8Array(width * height);
    // The wall sits 5px in from every edge, like the front page's, so the gap at the edge matches the gap between tiles.
    const inset = 5;
    const origin = { x: px(wall(), "left"), y: px(wall(), "top") };
    const paint = (x0: number, y0: number, w: number, h: number) => {
      for (
        let y = Math.max(0, Math.round(y0));
        y < Math.min(height, Math.round(y0 + h));
        y++
      ) {
        for (
          let x = Math.max(0, Math.round(x0));
          x < Math.min(width, Math.round(x0 + w));
          x++
        )
          hit[y * width + x] = 1;
      }
    };
    for (const t of tiles()) {
      const b = box(t);
      paint(origin.x + b.x, origin.y + b.y, b.w, b.h);
    }
    const s = box(slot());
    paint(s.x, s.y, s.w, s.h);
    expect(hit.reduce((a, b) => a + b, 0)).toBe(
      (width - 2 * inset) * (height - 2 * inset),
    );

    expect(s.x).toBeGreaterThanOrEqual(0);
    expect(s.y).toBeGreaterThanOrEqual(0);
    expect(s.x + s.w).toBeLessThanOrEqual(width);
    expect(s.y + s.h).toBeLessThanOrEqual(height);
  },
);

test("the tiles keep an even 10px between them: each box carries 5px of padding on every side", () => {
  show();
  for (const t of tiles()) expect(t.style.padding).toBe("5px");
});

const hue = (el: HTMLElement) => ({
  h: el.style.getPropertyValue("--th"),
  s: el.style.getPropertyValue("--ts"),
});

test("at rest the last word takes the most colourful tile beside the words", () => {
  show();
  const s = box(slot());
  const o = { x: px(wall(), "left"), y: px(wall(), "top") };
  const beside = tiles().filter((t) => {
    const b = box(t);
    const x = o.x + b.x;
    const y = o.y + b.y;
    return (
      x < s.x + s.w + 12 &&
      x + b.w > s.x - 12 &&
      y < s.y + s.h + 12 &&
      y + b.h > s.y - 12
    );
  });
  expect(beside.length).toBeGreaterThan(2);
  const most = Math.max(...beside.map((t) => parseInt(hue(t).s)));
  const got = hue(slot());
  expect(parseInt(got.s)).toBe(most);
  expect(beside.map((t) => hue(t).h)).toContain(got.h);
});

test("the words keep their resting colour when the tile that was hovered leaves on resize", () => {
  setViewport(390, 844);
  const phone = show();
  const rest = hue(slot());
  phone.unmount();

  setViewport(1280, 800);
  show();
  const last = tiles().at(-1)!;
  const b = box(last);
  const o = { x: px(wall(), "left"), y: px(wall(), "top") };
  fireEvent.pointerMove(document.querySelector(".screen")!, {
    pointerType: "mouse",
    clientX: o.x + b.x + b.w / 2,
    clientY: o.y + b.y + b.h / 2,
  });

  setViewport(390, 844);
  act(() => {
    window.dispatchEvent(new Event("resize"));
  });

  expect(hue(slot())).toEqual(rest);
});
