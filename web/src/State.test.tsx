// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { ErrorState } from "./State";

afterEach(cleanup);

test("two torn strips on screen never share clip ids", () => {
  const { container } = render(
    <>
      <ErrorState>One.</ErrorState>
      <ErrorState>Two.</ErrorState>
    </>,
  );

  const ids = [...container.querySelectorAll("clipPath")].map((c) => c.id);
  expect(ids).toHaveLength(4);
  expect(new Set(ids).size).toBe(4);
});
