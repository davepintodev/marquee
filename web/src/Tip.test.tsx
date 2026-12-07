// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { aboutOf, dune } from "./fixtures";
import { setupApp, titleApi } from "./testkit";
import { Tip } from "./Tip";
import { place } from "./tipPlace";

// Each test starts well past the last one's skip-delay window.
let clock = Date.now();
const fake = () => vi.useFakeTimers({ now: (clock += 60_000) });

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
  fireEvent.pointerEnter(first, mouse);
  wait(399);
  expect(pills()).toEqual([]);
  wait(1);
  expect(pills()).toEqual(["Rescan"]);
});

test("a pointer that leaves before 400ms gets no tip", () => {
  fake();
  const { first } = pair();
  fireEvent.pointerEnter(first, mouse);
  wait(200);
  fireEvent.pointerLeave(first, mouse);
  wait(1000);
  expect(pills()).toEqual([]);
});

test("the next tipped control within 300ms of a tip closing shows at once, later it waits again", () => {
  fake();
  const { first, second } = pair();
  fireEvent.pointerEnter(first, mouse);
  wait(400);
  fireEvent.pointerLeave(first, mouse);
  wait(150);
  expect(pills()).toEqual([]);
  wait(299);
  fireEvent.pointerEnter(second, mouse);
  expect(pills()).toEqual(["Dismiss"]);

  fireEvent.pointerLeave(second, mouse);
  wait(150 + 300);
  fireEvent.pointerEnter(first, mouse);
  expect(pills()).toEqual([]);
  wait(400);
  expect(pills()).toEqual(["Rescan"]);
});

test("the pointer can move onto the tip without closing it", () => {
  fake();
  const { first } = pair();
  fireEvent.pointerEnter(first, mouse);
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

test("a mouse press puts the tip away and the click still acts", () => {
  fake();
  const { first, onClick } = pair();
  fireEvent.pointerEnter(first, mouse);
  wait(400);
  fireEvent.pointerDown(first, mouse);
  fireEvent.click(first);
  expect(pills()).toEqual([]);
  expect(onClick).toHaveBeenCalledOnce();
});

test("keyboard focus shows the tip at once, and Esc or blur hides it", () => {
  const { first } = pair();
  fireEvent.keyDown(document.body, { key: "Tab" });
  act(() => first.focus());
  expect(pills()).toEqual(["Rescan"]);
  fireEvent.keyDown(first, { key: "Escape" });
  expect(pills()).toEqual([]);
  fireEvent.keyDown(document.body, { key: "Tab" });
  act(() => first.blur());
  act(() => first.focus());
  expect(pills()).toEqual(["Rescan"]);
  act(() => first.blur());
  expect(pills()).toEqual([]);
});

test("focus that is not :focus-visible shows nothing", () => {
  const { first } = pair();
  vi.spyOn(first, "matches").mockReturnValue(false);
  act(() => first.focus());
  expect(pills()).toEqual([]);
});

test("focus a dialog places after Enter does not pop a tip that would take its Esc", () => {
  const { first } = pair();
  fireEvent.keyDown(document.body, { key: "Enter" });
  act(() => first.focus());
  expect(pills()).toEqual([]);
});

test("a hover tip takes the first Esc even when focus is elsewhere", () => {
  fake();
  const outer = vi.fn();
  window.addEventListener("keydown", outer);
  const { first } = pair();
  fireEvent.pointerEnter(first, mouse);
  wait(400);
  fireEvent.keyDown(document.body, { key: "Escape" });
  expect(pills()).toEqual([]);
  expect(outer).not.toHaveBeenCalled();
  fireEvent.keyDown(document.body, { key: "Escape" });
  expect(outer).toHaveBeenCalledOnce();
  window.removeEventListener("keydown", outer);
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

test("a tap on a state glyph toggles its tip, and a tap elsewhere closes it", () => {
  render(
    <Tip text="On disk" glyph>
      <span>g</span>
    </Tip>,
  );
  const glyph = screen.getByText("g");
  const tap = () => {
    fireEvent.pointerDown(glyph, touch);
    fireEvent.pointerUp(glyph, touch);
    fireEvent.click(glyph);
  };
  tap();
  expect(pills()).toEqual(["On disk"]);
  tap();
  expect(pills()).toEqual([]);
  tap();
  fireEvent.pointerDown(document.body, touch);
  expect(pills()).toEqual([]);
});

test("a tip that is the name sets it once and keeps itself out of the accessibility tree", () => {
  const { first } = pair();
  expect(first.getAttribute("aria-label")).toBe("Rescan");
  expect(first.getAttribute("title")).toBeNull();
  expect(first.getAttribute("aria-describedby")).toBeNull();
  fireEvent.keyDown(document.body, { key: "Tab" });
  act(() => first.focus());
  expect(document.querySelector(".tip")!.getAttribute("aria-hidden")).toBe(
    "true",
  );
  expect(screen.queryByRole("tooltip")).toBeNull();
});

test("a control that already has a longer name keeps it", () => {
  render(
    <Tip text="Search">
      <button type="button" aria-label="Search for Big Baby">
        s
      </button>
    </Tip>,
  );
  expect(button("Search for Big Baby")).toBeTruthy();
});

test("a tip that adds detail describes the control, and only the detail is the description", () => {
  render(
    <Tip text="Waiting for its next search." lead="Wanted" detail>
      <button type="button" aria-label="Wanted">
        w
      </button>
    </Tip>,
  );
  const b = button("Wanted");
  const said = document.getElementById(b.getAttribute("aria-describedby")!)!;
  expect(said.textContent).toBe("Waiting for its next search.");
  expect(said.closest("[role=tooltip]")!.hasAttribute("hidden")).toBe(true);
  fireEvent.keyDown(document.body, { key: "Tab" });
  act(() => b.focus());
  expect(pills()).toEqual(["Wanted · Waiting for its next search."]);
});

test("no text means no tip and an untouched control", () => {
  render(
    <Tip text={undefined}>
      <a href="#/health">Health</a>
    </Tip>,
  );
  const link = screen.getByRole("link");
  fireEvent.keyDown(document.body, { key: "Tab" });
  act(() => link.focus());
  expect(link.getAttribute("aria-label")).toBeNull();
  expect(document.querySelector(".tip")).toBeNull();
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

test("on the title page, Esc on a focused step dot hides only its tip, and a second Esc leaves the page", async () => {
  const title = dune({
    badge: { state: "downloaded", label: "Downloaded" },
    file: { name: "Dune.mkv", sizeBytes: 1024 ** 3, release: "Dune-GRP" },
  });
  setupApp(titleApi(title, undefined, aboutOf()), `#/title/${title.id}`);
  const flow = await screen.findByRole("region", { name: /^Progress of / });
  const dot = within(flow).getByRole("button", { name: /^Search, done/ });
  fireEvent.keyDown(document.body, { key: "Tab" });
  act(() => dot.focus());
  expect(pills()).toEqual(["Search · found a release"]);

  fireEvent.keyDown(dot, { key: "Escape" });
  expect(pills()).toEqual([]);
  expect(window.location.hash).toBe(`#/title/${title.id}`);

  fireEvent.keyDown(dot, { key: "Escape" });
  await waitFor(() => expect(window.location.hash).not.toContain("title"));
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
  fireEvent.pointerEnter(button("Health"), mouse);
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
  act(() => first.focus());
  fireEvent.keyDown(first, { key: "Escape" });
  expect(pills()).toEqual([]);
  fireEvent.pointerEnter(first, mouse);
  fireEvent.pointerLeave(first, mouse);
  wait(1000);
  expect(pills()).toEqual([]);
});

test("a tap on a glyph inside a bigger control shows the tip and leaves the control alone", () => {
  const onClick = vi.fn();
  render(
    <button type="button" onClick={onClick}>
      <Tip text="Subtitles fetched" glyph detail>
        <span>s</span>
      </Tip>
    </button>,
  );
  const glyph = screen.getByText("s");
  fireEvent.pointerDown(glyph, touch);
  fireEvent.pointerUp(glyph, touch);
  fireEvent.click(glyph);
  expect(pills()).toEqual(["Subtitles fetched"]);
  expect(onClick).not.toHaveBeenCalled();
});

test("a tip with no room above or below stays on screen", () => {
  const anchor = { left: 200, top: 10, width: 44, bottom: 790 };
  expect(place(anchor, size, view)).toEqual({ left: 162, top: 8, side: "top" });
});
