// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { expect, test } from "vitest";
import { LookSlot } from "./LookSlot";

test("the look switcher is absent unless the build sets VITE_LOOK_SWITCHER=1", () => {
  expect(import.meta.env.VITE_LOOK_SWITCHER).not.toBe("1");
  const { container } = render(<LookSlot />);
  expect(container.innerHTML).toBe("");
  expect(document.documentElement.dataset.releases).toBeUndefined();
});
