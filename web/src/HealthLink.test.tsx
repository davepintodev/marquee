// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Health } from "./api/types";
import { json, setupApp } from "./testkit";

const check = (
  status: "ok" | "warning" | "error",
): Health["checks"][number] => ({
  id: "tmdb",
  name: "Check",
  status,
  message: "m",
});
const health = (...statuses: ("ok" | "warning" | "error")[]): Health => ({
  status: statuses.includes("error")
    ? "error"
    : statuses.includes("warning")
      ? "warning"
      : "ok",
  dryRun: false,
  checks: statuses.map(check),
  libraryTotals: {
    movies: { monitored: 0, onDisk: 0, total: 0 },
    episodes: { monitored: 0, onDisk: 0, total: 0 },
  },
  libraryProblems: [],
});

// The link's name stays "Health"; what is wrong is its description.
const attention = () =>
  waitFor(() => {
    const link = screen.getByRole("link", { name: "Health" });
    const id = link.getAttribute("aria-describedby");
    expect(id && document.getElementById(id)?.textContent).toBe(
      "something needs attention",
    );
    return link;
  });

function serve(answer: () => Response | Promise<Response>) {
  return (url: URL) => {
    if (url.pathname === "/api/wall") return json({ items: [] });
    if (url.pathname === "/api/health") return answer();
    return json({ error: "nope" }, 404);
  };
}

beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => {}));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.location.hash = "";
});

test("coming back from the Health page checks again", async () => {
  let failing = true;
  setupApp(
    serve(() => json(failing ? health("error") : health("ok"))),
    "#/grid",
  );
  fireEvent.click(await attention());
  await screen.findByRole("heading", { name: "Health" });
  failing = false;
  fireEvent.click(screen.getByRole("button", { name: "Close" }));

  await waitFor(() =>
    expect(
      screen.getByRole("link", { name: "Health" }).querySelector("i"),
    ).toBeNull(),
  );
});
