import { expect, test } from "vitest";
import { panelCols } from "./Results";

test.each([
  [390, 2],
  [1280, 5],
  [1440, 6],
  [1920, 6],
])("a %ipx wide page puts %i columns in the search panel", (width, cols) => {
  expect(panelCols(width)).toBe(cols);
});
