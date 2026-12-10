// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Releases } from "./api/types";
import { aboutOf, house, release, rels } from "./fixtures";
import { json, setupApp, titleApi } from "./testkit";

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.location.hash = "";
});

test("leaving an episode closes its list, and a late answer for it never lands in the next episode's list", async () => {
  let lateE02!: (r: Response) => void;
  const other: Releases = {
    candidates: [
      release(
        "rel-9",
        "House.S04E03.1080p",
        "WEBDL-1080p",
        1_073_741_824,
        "Comet",
      ),
    ],
    dropped: [],
  };
  setupApp(
    titleApi(
      house(),
      (url) => {
        if (!url.pathname.endsWith("/releases")) return undefined;
        if (url.searchParams.get("episode") === "s04e02")
          return new Promise<Response>(
            (res) => (lateE02 = res),
          ) as unknown as Response;
        return json(other);
      },
      aboutOf(),
    ),
    "#/title/series-2",
  );
  await screen.findByRole("heading", { name: "House", level: 1 });
  fireEvent.click(screen.getByRole("button", { name: /S04E02 Big Baby/ }));
  await waitFor(() => expect(lateE02).toBeDefined());

  fireEvent.click(
    screen.getByRole("button", { name: /S04E03 You Don't Want to Know/ }),
  );
  // A running download waits to be asked before it costs a search.
  fireEvent.click(
    await screen.findByRole("button", { name: "Choose release" }),
  );
  await screen.findByText("House.S04E03.1080p");
  lateE02(json(rels));
  await new Promise((r) => setTimeout(r, 50));

  expect(screen.getByText("House.S04E03.1080p")).toBeTruthy();
  expect(screen.queryByText("Dune.2021.2160p.WEB-DL")).toBeNull();
  expect(
    screen
      .getByRole("button", { name: /S04E02 Big Baby/ })
      .getAttribute("aria-expanded"),
  ).toBe("false");
});
