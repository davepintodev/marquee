// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Title, TitleSummary } from "./api/types";
import { json, setupApp, findSaid } from "./testkit";

const severance: TitleSummary = {
  id: "series-2",
  tmdbId: 2,
  kind: "series",
  title: "Severance",
  year: 2022,
  overview: "Work and life are split.",
  posterPath: "/api/images/poster/series-2",
  backdropPath: "/api/images/backdrop/series-2",
  inLibrary: false,
};
const dune: TitleSummary = {
  ...severance,
  id: "movie-1",
  tmdbId: 1,
  kind: "movie",
  title: "Dune",
  year: 2021,
};

const added = (t: TitleSummary): Title => ({
  ...t,
  inLibrary: true,
  monitored: true,
  badge: { state: "searching", label: "Searching" },
  seasons: [],
  historySummary: "Nothing tried yet.",
  history: [],
});

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.location.hash = "";
});

function serve(
  post: (init: Request) => Response | Promise<Response> = () =>
    json(added(severance), 201),
) {
  return (url: URL, init: Request) => {
    if (url.pathname === "/api/wall")
      return json({
        items: [
          { source: "trending", title: severance },
          { source: "trending", title: dune },
        ],
      });
    if (init.method === "POST" && url.pathname === "/api/titles")
      return post(init);
    return json({ error: "no such title in the library" }, 404);
  };
}

async function open(name: RegExp, post?: Parameters<typeof serve>[0]) {
  const app = setupApp(serve(post), "#/");
  fireEvent.click((await screen.findAllByRole("button", { name }))[0]);
  await screen.findByRole("main");
  return app;
}

const page = () => within(screen.getByRole("main"));
const toggle = () =>
  page().getByRole("button", { name: "Choose what to monitor" });
test("the main button of a series adds it with every episode monitored, and the page becomes the library title's", async () => {
  const { writes } = await open(/^Severance \(2022\)/);

  fireEvent.click(page().getByRole("button", { name: "Add" }));

  expect((await findSaid("status")).textContent).toMatch(
    /added.*severance.*all episodes/i,
  );
  expect(writes).toEqual([
    {
      method: "POST",
      path: "/api/titles",
      body: { kind: "series", tmdbId: 2, monitor: "all" },
    },
  ]);
  expect(
    await page().findByRole("button", { name: "Searching…" }),
  ).toBeTruthy();
  expect(
    page().queryByRole("button", { name: "Choose what to monitor" }),
  ).toBeNull();
});

test("Select seasons and episodes adds the series with nothing monitored and stays on its page, ready to tick episodes", async () => {
  const { writes } = await open(/^Severance \(2022\)/);
  fireEvent.click(toggle());

  fireEvent.click(
    within(screen.getByRole("menu")).getByRole("menuitem", {
      name: "Select seasons and episodes…",
    }),
  );

  expect((await findSaid("status")).textContent).toMatch(
    /added.*severance.*choose what to monitor/i,
  );
  expect(writes).toEqual([
    {
      method: "POST",
      path: "/api/titles",
      body: { kind: "series", tmdbId: 2, monitor: "none" },
    },
  ]);
  expect(window.location.hash).toBe("#/title/series-2");
  expect(
    screen.getByRole("heading", { name: "Severance", level: 1 }),
  ).toBeTruthy();
});

test("while an add is in flight the menu cannot start a second one", async () => {
  let release!: () => void;
  const hold = new Promise<void>((r) => (release = r));
  const { writes } = await open(/^Severance \(2022\)/, async () => {
    await hold;
    return json(added(severance), 201);
  });
  fireEvent.click(toggle());
  const first = within(screen.getByRole("menu")).getByRole("menuitem", {
    name: "Future episodes",
  });

  fireEvent.click(first);
  fireEvent.click(first);
  fireEvent.click(page().getByRole("button", { name: "Add" }));
  fireEvent.click(toggle());
  expect(screen.queryByRole("menu")).toBeNull();
  release();

  await page().findByRole("button", { name: "Searching…" });
  expect(writes).toHaveLength(1);
});
