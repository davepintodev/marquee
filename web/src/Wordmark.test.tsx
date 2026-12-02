// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import wordmarkFile from "../public/wordmark.svg?raw";
import { Wordmark } from "./Wordmark";

afterEach(cleanup);

const outline = (svg: string) => /<path[^>]* d="([^"]+)"/.exec(svg)?.[1];
const dot = (svg: string) => /<circle[^>]*>/.exec(svg)?.[0];
const attr = (tag: string | undefined, name: string) =>
  new RegExp(`${name}="([^"]+)"`).exec(tag ?? "")?.[1];

test("the letters take the page's text colour and the dot its accent, so both themes read", () => {
  const { container } = render(<Wordmark />);

  const letters = container.querySelector("path")!;
  expect(letters.getAttribute("fill")).toBe("currentColor");
  expect(container.querySelector("circle")!.getAttribute("class")).toBe(
    "mark-dot",
  );
});

test("the inline wordmark is the same drawing as the standalone SVG", () => {
  const { container } = render(<Wordmark />);
  const circle = container.querySelector("circle")!;

  expect(container.querySelector("path")!.getAttribute("d")).toBe(
    outline(wordmarkFile),
  );
  for (const name of ["cx", "cy", "r"]) {
    expect(circle.getAttribute(name)).toBe(attr(dot(wordmarkFile), name));
  }
  expect(container.querySelector("svg")!.getAttribute("viewBox")).toBe(
    attr(/<svg[^>]*>/.exec(wordmarkFile)?.[0], "viewBox"),
  );
});

test("the wordmark is named marquee", () => {
  const { getByRole } = render(<Wordmark />);

  expect(getByRole("img", { name: "marquee" })).toBeTruthy();
});
