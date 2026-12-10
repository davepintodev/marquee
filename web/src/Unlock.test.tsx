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

const tiles = () => [...document.querySelectorAll<HTMLElement>(".utile")];
const nudgeLine = () => screen.queryByText("Unlock to continue.");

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
