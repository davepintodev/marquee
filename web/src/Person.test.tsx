import { expect, test } from "vitest";
import { parseRoute } from "./route";

test("a person's address parses, and anything else is the wall", () => {
  expect(parseRoute("#/person/11")).toEqual({ name: "person", id: 11 });
  expect(parseRoute("#/person/0")).toEqual({ name: "wall" });
  expect(parseRoute("#/person/abc")).toEqual({ name: "wall" });
});
