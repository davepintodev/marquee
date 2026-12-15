import { expect, test } from "vitest";
import type { Badge } from "./api/types";
import { sameIds, withBadge } from "./liveBadges";

const down = (percent: number): Badge => ({
  state: "downloading",
  label: `Downloading ${percent}%`,
  percent,
});

test("a tick inside the same step leaves the badges as they were, a new step or state replaces it", () => {
  const first = withBadge({}, "a", down(41));
  expect(first.a).toEqual(down(41));
  expect(withBadge(first, "a", down(42))).toBe(first);
  expect(withBadge(first, "a", down(44))).toBe(first);
  const next = withBadge(first, "a", down(45));
  expect(next).not.toBe(first);
  expect(next.a).toEqual(down(45));
  const caching: Badge = { state: "caching", label: "Fetching", percent: 42 };
  expect(withBadge(first, "a", caching).a).toBe(caching);
  expect(withBadge(first, "b", down(41))).not.toBe(first);
  expect(withBadge(first, "a", null).a).toBeNull();
});

test("a title that left the library stays left", () => {
  const gone = withBadge({}, "a", null);
  expect(withBadge(gone, "a", null)).toBe(gone);
});

test("sameIds compares members, not identity", () => {
  expect(sameIds(new Set(["a", "b"]), new Set(["b", "a"]))).toBe(true);
  expect(sameIds(new Set(["a"]), new Set(["a", "b"]))).toBe(false);
  expect(sameIds(new Set(["a", "c"]), new Set(["a", "b"]))).toBe(false);
});
