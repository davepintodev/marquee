// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Toaster, type ToastMsg } from "./Toast";
import { getSaid } from "./testkit";

const msg = (over: Partial<ToastMsg> = {}): ToastMsg => ({
  n: 1,
  text: "Added “Dune”.",
  kind: "ok",
  ...over,
});

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

// The exit animation starts its own timer after a render, so time is advanced in steps with a flush between them.
const settle = async (ms: number) => {
  for (let left = ms; left > 0; left -= 100)
    await act(() => vi.advanceTimersByTimeAsync(Math.min(100, left)));
};

test("a confirmation is a status that dismisses itself", async () => {
  const onDismiss = vi.fn();
  render(<Toaster toast={msg()} onDismiss={onDismiss} />);

  expect(getSaid("status").textContent).toContain("Added “Dune”.");
  await settle(4000);
  expect(onDismiss).not.toHaveBeenCalled();
  await settle(2000);
  expect(onDismiss).toHaveBeenCalledTimes(1);
});

test("an error is an alert and stays longer than a confirmation", async () => {
  const onDismiss = vi.fn();
  render(
    <Toaster
      toast={msg({ kind: "error", text: "Could not add it." })}
      onDismiss={onDismiss}
    />,
  );

  expect(getSaid("alert").textContent).toContain("Could not add it.");
  await settle(6000);
  expect(onDismiss).not.toHaveBeenCalled();
  await settle(2500);
  expect(onDismiss).toHaveBeenCalledTimes(1);
});

test("hovering holds the timer; leaving lets it run", async () => {
  const onDismiss = vi.fn();
  render(<Toaster toast={msg()} onDismiss={onDismiss} />);

  fireEvent.pointerEnter(document.querySelector(".toast")!);
  await settle(20000);
  expect(onDismiss).not.toHaveBeenCalled();

  fireEvent.pointerLeave(document.querySelector(".toast")!);
  await settle(6000);
  expect(onDismiss).toHaveBeenCalledTimes(1);
});

test("leaving with the pointer keeps the toast while keyboard focus is still inside it", async () => {
  const onDismiss = vi.fn();
  render(
    <Toaster
      toast={msg({ kind: "error", text: "Could not add it." })}
      onDismiss={onDismiss}
    />,
  );
  const toast = getSaid("alert");

  fireEvent.pointerEnter(toast);
  act(() => screen.getByRole("button", { name: "Dismiss" }).focus());
  fireEvent.pointerLeave(toast);
  await settle(20000);
  expect(onDismiss).not.toHaveBeenCalled();

  act(() => screen.getByRole("button", { name: "Dismiss" }).blur());
  await settle(9000);
  expect(onDismiss).toHaveBeenCalledTimes(1);
});

test("a toast with an action stays until it is dismissed, and says its action out loud", async () => {
  const onDismiss = vi.fn();
  render(
    <Toaster
      toast={msg({
        text: "Not interested in “Dune”.",
        action: { label: "Undo", onClick: () => {} },
      })}
      onDismiss={onDismiss}
    />,
  );

  await settle(60000);

  expect(onDismiss).not.toHaveBeenCalled();
  expect(getSaid("status").textContent).toContain("Undo is available");
  fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
  await settle(300);
  expect(onDismiss).toHaveBeenCalledTimes(1);
});

test("a newer toast replaces the old one with its own timer", async () => {
  const onDismiss = vi.fn();
  const { rerender } = render(<Toaster toast={msg()} onDismiss={onDismiss} />);
  await settle(4000);

  rerender(
    <Toaster toast={msg({ n: 2, text: "Queued." })} onDismiss={onDismiss} />,
  );
  await settle(4000);

  expect(getSaid("status").textContent).toContain("Queued.");
  expect(onDismiss).not.toHaveBeenCalled();
});
