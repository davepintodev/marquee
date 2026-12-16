// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Tip } from "./Tip";
import { place } from "./tipPlace";

// Each test starts well past the last one's skip-delay window.
let clock = Date.now();
const fake = () => {
  clock += 60_000;
  vi.useFakeTimers({ now: clock });
};

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  window.location.hash = "";
});

const pills = () =>
  [...document.querySelectorAll<HTMLElement>(".tip:not([hidden])")].map(
    (p) => p.textContent,
  );
const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
const button = (name: string) => screen.getByRole("button", { name });
const mouse = { pointerType: "mouse" };
const touch = { pointerType: "touch" };
// A real pointer that comes over a control also moves on it.
const hover = (el: Element) => {
  fireEvent.pointerEnter(el, mouse);
  fireEvent.pointerMove(el, mouse);
};

function pair(onClick = vi.fn()) {
  render(
    <>
      <Tip text="Rescan">
        <button type="button" onClick={onClick}>
          r
        </button>
      </Tip>
      <Tip text="Dismiss">
        <button type="button">d</button>
      </Tip>
    </>,
  );
  return {
    first: button("Rescan"),
    second: button("Dismiss"),
    onClick,
  };
}

test("a resting pointer gets the tip after 400ms", () => {
  fake();
  const { first } = pair();
  hover(first);
  wait(399);
  expect(pills()).toEqual([]);
  wait(1);
  expect(pills()).toEqual(["Rescan"]);
});

test("a pointer that leaves before 400ms gets no tip", () => {
  fake();
  const { first } = pair();
  hover(first);
  wait(200);
  fireEvent.pointerLeave(first, mouse);
  wait(1000);
  expect(pills()).toEqual([]);
});

test("the next tipped control within 300ms of a tip closing shows at once, later it waits again", () => {
  fake();
  const { first, second } = pair();
  hover(first);
  wait(400);
  fireEvent.pointerLeave(first, mouse);
  wait(150);
  expect(pills()).toEqual([]);
  wait(299);
  hover(second);
  expect(pills()).toEqual(["Dismiss"]);

  fireEvent.pointerLeave(second, mouse);
  wait(150 + 300);
  hover(first);
  expect(pills()).toEqual([]);
  wait(400);
  expect(pills()).toEqual(["Rescan"]);
});

test("a control that appears under a resting pointer opens no tip until the pointer moves", () => {
  fake();
  const { first, second } = pair();
  hover(first);
  wait(400);
  fireEvent.pointerDown(first, mouse);
  expect(pills()).toEqual([]);
  fireEvent.pointerEnter(second, mouse);
  wait(1000);
  expect(pills()).toEqual([]);
  fireEvent.pointerMove(second, mouse);
  wait(400);
  expect(pills()).toEqual(["Dismiss"]);
});

test("the pointer can move onto the tip without closing it", () => {
  fake();
  const { first } = pair();
  hover(first);
  wait(400);
  const pill = document.querySelector(".tip")!;
  fireEvent.pointerLeave(first, mouse);
  wait(50);
  fireEvent.pointerEnter(pill, mouse);
  wait(1000);
  expect(pills()).toEqual(["Rescan"]);
  fireEvent.pointerLeave(pill, mouse);
  wait(150);
  expect(pills()).toEqual([]);
});

test("a tap on a button acts at once with no tip", () => {
  fake();
  const { first, onClick } = pair();
  fireEvent.pointerEnter(first, touch);
  fireEvent.pointerDown(first, touch);
  wait(150);
  fireEvent.pointerUp(first, touch);
  fireEvent.pointerLeave(first, touch);
  fireEvent.click(first);
  wait(1000);
  expect(onClick).toHaveBeenCalledOnce();
  expect(pills()).toEqual([]);
});

test("a long press shows the tip, cancels the click and the context menu", () => {
  fake();
  const { first, onClick } = pair();
  fireEvent.pointerDown(first, touch);
  wait(449);
  expect(pills()).toEqual([]);
  wait(1);
  expect(pills()).toEqual(["Rescan"]);
  expect(fireEvent.contextMenu(first)).toBe(false);
  fireEvent.pointerUp(first, touch);
  fireEvent.pointerLeave(first, touch);
  fireEvent.click(first);
  expect(onClick).not.toHaveBeenCalled();
  wait(1000);
  expect(pills()).toEqual(["Rescan"]);

  fireEvent.pointerDown(document.body, touch);
  expect(pills()).toEqual([]);
  fireEvent.pointerDown(first, touch);
  fireEvent.pointerUp(first, touch);
  fireEvent.click(first);
  expect(onClick).toHaveBeenCalledOnce();
});

test("a finger that moves is scrolling, not long-pressing", () => {
  fake();
  const { first } = pair();
  fireEvent.pointerDown(first, { ...touch, clientX: 10, clientY: 10 });
  fireEvent.pointerMove(first, { ...touch, clientX: 10, clientY: 40 });
  wait(1000);
  expect(pills()).toEqual([]);
});

const view = { width: 400, height: 800 };
const size = { width: 120, height: 28 };

test.each([
  ["centred above", { left: 200, top: 300 }, { left: 162, top: 266 }, "top"],
  [
    "below at the top edge",
    { left: 200, top: 10 },
    { left: 162, top: 60 },
    "bottom",
  ],
  [
    "held off the left edge",
    { left: 0, top: 300 },
    { left: 8, top: 266 },
    "top",
  ],
  [
    "lined up with a control near the left edge",
    { left: 40, top: 300 },
    { left: 40, top: 266 },
    "top",
  ],
  [
    "lined up with a control near the right edge",
    { left: 340, top: 300 },
    { left: 264, top: 266 },
    "top",
  ],
  [
    "held off the right edge",
    { left: 356, top: 300 },
    { left: 272, top: 266 },
    "top",
  ],
])("the tip sits %s", (_, at, want, side) => {
  const anchor = { ...at, width: 44, bottom: at.top + 44 };
  expect(place(anchor, size, view)).toEqual({ ...want, side });
});

test("a tip whose text goes away and comes back stays closed", () => {
  fake();
  const view = (text?: string) => (
    <Tip text={text}>
      <button type="button" aria-label="Health">
        h
      </button>
    </Tip>
  );
  const { rerender } = render(view("Health · needs attention"));
  hover(button("Health"));
  wait(400);
  expect(pills()).toEqual(["Health · needs attention"]);
  rerender(view(undefined));
  rerender(view("Health · needs attention"));
  wait(1000);
  expect(pills()).toEqual([]);
});

test("a pointer that sweeps over a focused control after Esc opens no tip", () => {
  fake();
  const { first } = pair();
  fireEvent.keyDown(document.body, { key: "Tab" });
  act(() => first.focus());
  expect(pills()).toEqual(["Rescan"]);
  fireEvent.keyDown(first, { key: "Escape" });
  expect(pills()).toEqual([]);
  hover(first);
  fireEvent.pointerLeave(first, mouse);
  wait(1000);
  expect(pills()).toEqual([]);
});

test("a tip with no room above or below stays on screen", () => {
  const anchor = { left: 200, top: 10, width: 44, bottom: 790 };
  expect(place(anchor, size, view)).toEqual({ left: 162, top: 8, side: "top" });
});
