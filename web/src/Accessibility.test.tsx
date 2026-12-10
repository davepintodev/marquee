// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { TitleSummary } from "./api/types";
import { Notice } from "./Notice";
import { ErrorState } from "./State";
import { json, setupApp, type Handler } from "./testkit";
import { Toaster } from "./Toast";

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.location.hash = "";
});

const summary = (tmdbId: number, title: string): TitleSummary => ({
  id: `movie-${tmdbId}`,
  tmdbId,
  kind: "movie",
  title,
  year: 2020,
  overview: "",
  posterPath: `/api/images/poster/movie-${tmdbId}`,
  backdropPath: `/api/images/backdrop/movie-${tmdbId}`,
  inLibrary: true,
  monitored: true,
  badge: { state: "downloaded", label: "Downloaded" },
});
const found = [summary(1, "Alien"), summary(2, "Heat")];
const fresh = found.map((t) => ({
  ...t,
  id: `movie-${t.tmdbId + 100}`,
  inLibrary: false,
  monitored: undefined,
  badge: undefined,
}));

const home: Handler = (url) => {
  if (url.pathname === "/api/wall")
    return json({
      items: found.map((title) => ({ source: "library", title })),
    });
  if (url.pathname === "/api/search") return json({ results: found });
  if (url.pathname === "/api/explore") return json({ shelves: [] });
  if (url.pathname === "/api/health") return json({ checks: [] });
  return json({ error: "nope" }, 404);
};

const statuses = () => screen.queryAllByRole("status");

test("Discover's count lands in a status region mounted empty before the titles", async () => {
  let answer: (r: Response) => void = () => {};
  setupApp((url, init) => {
    if (url.pathname === "/api/discover")
      return new Promise<Response>((r) => (answer = r));
    return home(url, init);
  }, "#/explore/discover");
  await screen.findByRole("group", { name: "Discover filters" });
  const empty = statuses().filter((s) => s.textContent === "");

  answer(json({ results: fresh, page: 1, totalPages: 1 }));

  const said = await waitFor(() => {
    const el = statuses().find((s) => s.textContent === "2 titles");
    expect(el).toBeTruthy();
    return el!;
  });
  expect(empty).toContain(said);
});

function Raised({ gone }: { gone?: boolean }) {
  return (
    <>
      <main data-landing tabIndex={-1}>
        page
      </main>
      {!gone && <button type="button">trigger</button>}
      <Toaster
        toast={{ n: 1, text: "Added.", kind: "ok" }}
        onDismiss={() => {}}
      />
    </>
  );
}

test("a toast whose trigger is gone hands focus to the page, on Esc too", () => {
  render(<Raised gone />);
  const dismiss = screen.getByRole("button", { name: "Dismiss" });
  fireEvent.keyDown(document.body, { key: "Tab" });
  act(() => dismiss.focus());
  // The first Esc only puts the button's tip away.
  fireEvent.keyDown(dismiss, { key: "Escape" });
  expect(document.activeElement).toBe(dismiss);
  fireEvent.keyDown(dismiss, { key: "Escape" });

  expect(document.activeElement).toBe(screen.getByRole("main"));
});

test("a newer toast replacing a focused one does not drop focus", () => {
  const ui = (n: number) => (
    <>
      <button type="button">trigger</button>
      <Toaster
        toast={n ? { n, text: `Added ${n}.`, kind: "ok" } : null}
        onDismiss={() => {}}
      />
    </>
  );
  const view = render(ui(0));
  const trigger = screen.getByRole("button", { name: "trigger" });
  trigger.focus();
  view.rerender(ui(1));
  screen.getByRole("button", { name: "Dismiss" }).focus();

  view.rerender(ui(2));

  expect(document.activeElement).toBe(trigger);
});

test("the toast regions wait empty for a toast to be put into them", () => {
  const view = render(<Toaster toast={null} onDismiss={() => {}} />);
  const status = screen.getByRole("status");
  const alert = screen.getByRole("alert");
  expect(status.textContent).toBe("");
  expect(alert.textContent).toBe("");

  view.rerender(
    <Toaster
      toast={{ n: 1, text: "Added.", kind: "ok" }}
      onDismiss={() => {}}
    />,
  );
  expect(status.textContent).toContain("Added.");

  view.rerender(
    <Toaster
      toast={{ n: 2, text: "Broke.", kind: "error" }}
      onDismiss={() => {}}
    />,
  );
  expect(alert.textContent).toContain("Broke.");
  expect(status.textContent).toBe("");
});

test.each([
  ["ErrorState", <ErrorState key="e">Broke.</ErrorState>],
  [
    "Notice",
    <Notice key="n" tone="error">
      Broke.
    </Notice>,
  ],
])("%s mounts its alert empty and fills it after", async (_, ui) => {
  render(ui);
  const alert = screen.getByRole("alert");
  expect(alert.textContent).toBe("");
  await waitFor(() => expect(alert.textContent).toBe("Broke."));
});
