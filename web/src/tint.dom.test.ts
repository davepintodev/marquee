// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { tintOf } from "./tint";

afterEach(() => {
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

test("a tile already on screen is sampled in place, with no second fetch", async () => {
  const shown = document.createElement("img");
  shown.setAttribute("src", "/api/images/backdrop/movie-1");
  document.body.append(shown);
  const made = vi.fn();
  vi.stubGlobal(
    "Image",
    class {
      constructor() {
        made();
      }
    },
  );

  const found = tintOf("/api/images/backdrop/movie-1");
  shown.dispatchEvent(new Event("error"));

  await expect(found).resolves.toBeNull();
  expect(made).not.toHaveBeenCalled();
});
