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

test("the Health icon opens the Health page", async () => {
  setupApp(
    serve(() => json(health("ok", "ok"))),
    "#/grid",
  );

  const link = await screen.findByRole("link", { name: "Health" });
  fireEvent.click(link);
  await screen.findByRole("heading", { name: "Health" });
  await screen.findByRole("list", { name: /checks/i });
});

test("the link has no dot while every check passes, and a warning alone is not a failure", async () => {
  setupApp(
    serve(() => json(health("ok", "warning"))),
    "#/grid",
  );

  const link = await screen.findByRole("link", { name: "Health" });
  await new Promise((r) => setTimeout(r, 20));
  expect(link.querySelector("i")).toBeNull();
  expect(link.getAttribute("aria-label")).toBe("Health");
});

test("a failing check puts a dot on the icon, and its tip says something needs attention", async () => {
  setupApp(
    serve(() => json(health("ok", "error"))),
    "#/grid",
  );

  const link = await attention();
  expect(link.getAttribute("aria-label")).toBe("Health");
  expect(link.querySelector("i")?.getAttribute("aria-hidden")).toBe("true");
  fireEvent.pointerEnter(link, { pointerType: "mouse" });
  await waitFor(() =>
    expect(document.querySelector(".tip:not([hidden])")?.textContent).toBe(
      "Health · something needs attention",
    ),
  );
});

test("the link has no dot while Health is loading and when the request fails", async () => {
  let release!: (r: Response) => void;
  const pending = new Promise<Response>((r) => (release = r));
  const { calls } = setupApp(
    serve(() => pending),
    "#/grid",
  );
  const link = await screen.findByRole("link", { name: "Health" });
  await waitFor(() =>
    expect(calls.some((u) => u.pathname === "/api/health")).toBe(true),
  );
  expect(link.querySelector("i")).toBeNull();
  release(json({ error: "down" }, 500));
  await new Promise((r) => setTimeout(r, 20));
  expect(
    screen.getByRole("link", { name: "Health" }).querySelector("i"),
  ).toBeNull();
  expect(
    screen.getByRole("link", { name: "Health" }).getAttribute("aria-label"),
  ).toBe("Health");
  expect(screen.getByRole("searchbox")).toBeTruthy();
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
