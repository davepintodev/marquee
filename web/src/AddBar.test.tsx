// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Title, TitleSummary } from "./api/types";
import { profiles } from "./fixtures";
import { json, setupApp, findSaid, querySaid } from "./testkit";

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
  withProfiles = false,
) {
  return (url: URL, init: Request) => {
    if (withProfiles && url.pathname === "/api/profiles") return json(profiles);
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

async function open(
  name: RegExp,
  post?: Parameters<typeof serve>[0],
  withProfiles = false,
) {
  const app = setupApp(serve(post, withProfiles), "#/");
  fireEvent.click((await screen.findAllByRole("button", { name }))[0]);
  await screen.findByRole("main");
  return app;
}

const page = () => within(screen.getByRole("main"));
const toggle = () =>
  page().getByRole("button", { name: "Choose what to monitor" });
const menuNames = () =>
  within(screen.getByRole("menu"))
    .getAllByRole("menuitem")
    .map((i) => i.textContent);

const options = [
  ["All episodes", "all", /all episodes/i],
  ["Future episodes", "future", /future episodes/i],
  ["First season", "first_season", /first season/i],
  ["Latest season", "latest_season", /latest season/i],
  ["None", "none", /nothing monitored/i],
] as const;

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

test("a movie keeps its single add button, which sends no monitor choice", async () => {
  const { writes } = await open(/^Dune \(2021\)/, () => json(added(dune), 201));

  expect(
    page().queryByRole("button", { name: "Choose what to monitor" }),
  ).toBeNull();
  fireEvent.click(page().getByRole("button", { name: "Add" }));

  expect((await findSaid("status")).textContent).toMatch(/added.*dune/i);
  expect(writes).toEqual([
    { method: "POST", path: "/api/titles", body: { kind: "movie", tmdbId: 1 } },
  ]);
});

test("ArrowDown on the closed toggle opens the menu", async () => {
  await open(/^Severance \(2022\)/);

  fireEvent.keyDown(toggle(), { key: "ArrowDown" });

  expect(screen.getByRole("menu")).toBeTruthy();
  expect(document.activeElement).toBe(
    within(screen.getByRole("menu")).getAllByRole("menuitem")[0],
  );
});

test("Esc with focus back on the toggle while the menu is open still closes only the menu", async () => {
  await open(/^Severance \(2022\)/);
  fireEvent.click(toggle());
  toggle().focus();

  fireEvent.keyDown(toggle(), { key: "Escape" });

  expect(screen.queryByRole("menu")).toBeNull();
  expect(window.location.hash).toBe("#/title/series-2");
});

test("pressing the toggle again or clicking elsewhere closes the menu", async () => {
  await open(/^Severance \(2022\)/);

  fireEvent.click(toggle());
  fireEvent.click(toggle());
  expect(screen.queryByRole("menu")).toBeNull();

  fireEvent.click(toggle());
  fireEvent.pointerDown(
    page().getByRole("heading", { name: "Severance", level: 1 }),
  );
  expect(screen.queryByRole("menu")).toBeNull();
});

test("a failed add shows the message, closes the menu and can be tried again", async () => {
  let up = false;
  const { writes } = await open(/^Severance \(2022\)/, () =>
    up
      ? json(added(severance), 201)
      : json({ error: "TMDB did not answer" }, 502),
  );
  fireEvent.click(toggle());

  fireEvent.click(
    within(screen.getByRole("menu")).getByRole("menuitem", {
      name: "Select seasons and episodes…",
    }),
  );

  expect(
    (await findSaid("alert", screen.getByRole("main"))).textContent,
  ).toContain("TMDB did not answer");
  expect(querySaid("status")).toBeNull();
  expect(screen.queryByRole("menu")).toBeNull();
  expect(toggle().getAttribute("aria-disabled")).not.toBe("true");

  up = true;
  fireEvent.click(toggle());
  fireEvent.click(
    within(screen.getByRole("menu")).getByRole("menuitem", {
      name: "First season",
    }),
  );
  await page().findByRole("button", { name: "Searching…" });
  expect(querySaid("alert", screen.getByRole("main"))).toBeNull();
  expect(writes.map((w) => (w.body as { monitor: string }).monitor)).toEqual([
    "none",
    "first_season",
  ]);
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

test.each([
  ["Future episodes", "future"],
  ["Select seasons and episodes…", "none"],
])(
  "Try again after a failed %s add retries with the same monitor choice",
  async (label, monitor) => {
    let up = false;
    const { writes } = await open(/^Severance \(2022\)/, () =>
      up
        ? json(added(severance), 201)
        : json({ error: "TMDB did not answer" }, 502),
    );
    fireEvent.click(toggle());
    fireEvent.click(
      within(screen.getByRole("menu")).getByRole("menuitem", { name: label }),
    );
    await findSaid("alert", screen.getByRole("main"));

    up = true;
    fireEvent.click(page().getByRole("button", { name: "Try again" }));

    await page().findByRole("button", { name: "Searching…" });
    expect(writes.map((w) => (w.body as { monitor: string }).monitor)).toEqual([
      monitor,
      monitor,
    ]);
  },
);

const picker = () => page().findByRole("combobox", { name: "Quality profile" });

test("adding with the picker left alone sends no profile, so the title keeps following the default", async () => {
  const { writes } = await open(/^Severance \(2022\)/, undefined, true);
  await picker();

  fireEvent.click(page().getByRole("button", { name: "Add" }));

  await findSaid("status");
  expect(writes).toEqual([
    {
      method: "POST",
      path: "/api/titles",
      body: { kind: "series", tmdbId: 2, monitor: "all" },
    },
  ]);
});

test("when the profiles cannot be loaded the add still works and no picker shows", async () => {
  const { writes } = await open(/^Severance \(2022\)/);

  expect(page().queryByRole("combobox")).toBeNull();
  fireEvent.click(page().getByRole("button", { name: "Add" }));

  await findSaid("status");
  expect(writes).toHaveLength(1);
});
