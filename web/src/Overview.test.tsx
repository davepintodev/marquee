// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { Overview } from "./TitleParts";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function measured(scroll: number, client: number) {
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(
    scroll,
  );
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(
    client,
  );
}

test("an overview that is cut offers More, and More shows all of it", () => {
  measured(300, 120);
  render(<Overview text="A long story." />);
  const more = screen.getByRole("button", { name: "More" });
  const text = screen.getByText("A long story.");
  expect(more.getAttribute("aria-expanded")).toBe("false");
  expect(text.hasAttribute("data-open")).toBe(false);

  fireEvent.click(more);

  expect(text.hasAttribute("data-open")).toBe(true);
  expect(
    screen.getByRole("button", { name: "Less" }).getAttribute("aria-expanded"),
  ).toBe("true");

  fireEvent.click(screen.getByRole("button", { name: "Less" }));
  expect(text.hasAttribute("data-open")).toBe(false);
});

test("an overview that fits has no button", () => {
  measured(100, 100);
  render(<Overview text="Short." />);
  expect(screen.queryByRole("button")).toBeNull();
});
