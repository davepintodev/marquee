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
