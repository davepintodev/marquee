// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Person, Title, TitleSummary } from "./api/types";
import { aboutOf } from "./fixtures";
import { parseRoute } from "./route";
import { json, setupApp, type Handler } from "./testkit";

const summary = (
  tmdbId: number,
  title: string,
  inLibrary = false,
): TitleSummary => ({
  id: `movie-${tmdbId}`,
  tmdbId,
  kind: "movie",
  title,
  year: 2020,
  overview: "",
  posterPath: `/api/images/poster/movie-${tmdbId}`,
  backdropPath: `/api/images/backdrop/movie-${tmdbId}`,
  inLibrary,
  ...(inLibrary
    ? { monitored: true, badge: { state: "downloaded", label: "Downloaded" } }
    : {}),
});

const alien = summary(1, "Alien", true);
const heat = summary(5, "Heat");
const stray = summary(7, "Stray");

const hugh: Person = {
  personId: 11,
  name: "Hugh Laurie",
  biography: "An English actor.\n\nAnd a musician.",
  profilePath: "/api/people/11/image",
  knownFor: "Acting",
  birthday: "1959-06-11",
  placeOfBirth: "Oxford, England, UK",
  credits: [
    { title: heat, character: "Doctor", score: 8.3 },
    { title: alien, character: "Ash", score: 8.1 },
    { title: stray, character: "" },
  ],
};

const full = (t: TitleSummary): Title => ({
  ...t,
  seasons: [],
  historySummary: "",
  history: [],
});

function serve(
  person: () => Response = () => json(hugh),
  personId = 11,
): Handler {
  const everyone = [alien, heat, stray];
  return (url, init) => {
    if (url.pathname === "/api/wall")
      return json({ items: [{ source: "library", title: alien }] });
    if (url.pathname === `/api/people/${personId}`) return person();
    if (/\/about$/.test(url.pathname)) return json(aboutOf({ similar: [] }));
    const one = /^\/api\/titles\/([^/]+)$/.exec(url.pathname);
    const t = everyone.find((x) => x.id === one?.[1]);
    if (one && t && init.method === "GET")
      return t.inLibrary ? json(full(t)) : json({ error: "nope" }, 404);
    return json({ error: "nope" }, 404);
  };
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-18T12:00:00Z") });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  window.location.hash = "";
});

const heading = (name: string) =>
  screen.findByRole("heading", { name, level: 1 });

async function openAlienFromGrid() {
  setupApp(serve(), "#/grid");
  fireEvent.click(
    await within(
      await screen.findByRole("list", { name: "Library titles" }),
    ).findByRole("button", { name: /^Alien/ }),
  );
  await heading("Alien");
}

async function openHugh() {
  await openAlienFromGrid();
  fireEvent.click(await screen.findByRole("button", { name: /Hugh Laurie/ }));
  await waitFor(() => expect(window.location.hash).toBe("#/person/11"));
  await screen.findByRole("heading", { name: "Known for" });
}

test("a person's address parses, and anything else is the wall", () => {
  expect(parseRoute("#/person/11")).toEqual({ name: "person", id: 11 });
  expect(parseRoute("#/person/0")).toEqual({ name: "wall" });
  expect(parseRoute("#/person/abc")).toEqual({ name: "wall" });
});

test("a cast member opens their person view, and Back and Esc return to the title page", async () => {
  await openHugh();
  expect(await heading("Hugh Laurie")).toBeTruthy();
  expect(
    screen.getByText(
      "Acting · Born 11 June 1959 (age 67) · Oxford, England, UK",
    ),
  ).toBeTruthy();
  expect(screen.getByText("An English actor.")).toBeTruthy();
  expect(screen.queryByText("And a musician.")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Read more" }));
  const bio = screen.getByRole("dialog", { name: "About Hugh Laurie" });
  expect(within(bio).getByText("And a musician.")).toBeTruthy();
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(window.location.hash).toBe("#/person/11");
  expect(document.activeElement?.textContent).toBe("Read more");
  expect(document.querySelector<HTMLImageElement>(".ps-photo img")!.src).toBe(
    "http://marquee.test/api/people/11/image",
  );

  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  await waitFor(() => expect(window.location.hash).toBe("#/title/movie-1"));
  await heading("Alien");

  // Opened again from the cast, the view starts at the top: the title's poster in the filmography does not take focus.
  fireEvent.click(await screen.findByRole("button", { name: /Hugh Laurie/ }));
  await heading("Hugh Laurie");
  await new Promise((r) => setTimeout(r, 0));
  expect(document.activeElement?.closest(".ps-grid")).toBeNull();
  fireEvent.keyDown(document, { key: "Escape" });
  await waitFor(() => expect(window.location.hash).toBe("#/title/movie-1"));
});

test("the filmography keeps the service's order, with the character, the score and a library badge", async () => {
  await openHugh();
  const cells = within(
    screen.getByRole("heading", { name: "Known for" }).closest("section")!,
  ).getAllByRole("button");
  expect(cells.map((c) => c.getAttribute("aria-label"))).toEqual([
    "Heat (2020)",
    "Alien (2020), Downloaded",
    "Stray (2020)",
  ]);
  expect(within(cells[0]).getByText("Doctor · 8.3")).toBeTruthy();
  expect(within(cells[1]).getByText("Downloaded")).toBeTruthy();
  expect(within(cells[0]).queryByText("Downloaded")).toBeNull();
  expect(screen.getByText("3 titles, best rated first")).toBeTruthy();
});

test("a poster in the filmography opens its title, steps through the filmography and comes back to the person", async () => {
  await openHugh();
  fireEvent.click(
    within(
      screen.getByRole("heading", { name: "Known for" }).closest("section")!,
    ).getByRole("button", { name: "Alien (2020), Downloaded" }),
  );
  await heading("Alien");
  expect(
    screen
      .getByRole("button", { name: /^Previous title/ })
      .getAttribute("aria-label"),
  ).toBe("Previous title: Heat");
  fireEvent.keyDown(window, { key: "ArrowRight" });
  await waitFor(() => expect(window.location.hash).toBe("#/title/movie-7"));
  expect(screen.queryByRole("button", { name: /^Next title/ })).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  await waitFor(() => expect(window.location.hash).toBe("#/person/11"));
  await heading("Hugh Laurie");
  await waitFor(() =>
    expect(document.activeElement?.getAttribute("data-tid")).toBe("movie-7"),
  );
});

test("arrow keys inside the Remove question do not step to the next title", async () => {
  await openHugh();
  fireEvent.click(
    within(
      screen.getByRole("heading", { name: "Known for" }).closest("section")!,
    ).getByRole("button", { name: "Alien (2020), Downloaded" }),
  );
  await heading("Alien");
  const here = window.location.hash;
  fireEvent.click(screen.getByRole("button", { name: "More actions" }));
  fireEvent.click(screen.getByRole("button", { name: "Remove…" }));
  const keep = await screen.findByRole("button", { name: "Keep it" });

  fireEvent.keyDown(keep, { key: "ArrowRight" });

  expect(window.location.hash).toBe(here);
  expect(screen.getByRole("alertdialog")).toBeTruthy();
});

test("arrow keys inside the More menu do not step to the next title", async () => {
  await openHugh();
  fireEvent.click(
    within(
      screen.getByRole("heading", { name: "Known for" }).closest("section")!,
    ).getByRole("button", { name: "Alien (2020), Downloaded" }),
  );
  await heading("Alien");
  const here = window.location.hash;
  const more = screen.getByRole("button", { name: "More actions" });
  fireEvent.click(more);

  fireEvent.keyDown(screen.getByRole("button", { name: "Remove…" }), {
    key: "ArrowRight",
  });

  expect(window.location.hash).toBe(here);
  expect(more.getAttribute("aria-expanded")).toBe("true");
});

test("when TMDB fails the person view shows the usual error, and Try again asks again", async () => {
  // Another person than the other tests', whose last answer the screen keeps.
  let fail = true;
  setupApp(
    serve(
      () =>
        fail
          ? json({ error: "TMDB is not answering; try again shortly" }, 502)
          : json({ ...hugh, personId: 12 }),
      12,
    ),
    "#/person/12",
  );
  expect(
    await screen.findByText("TMDB is not answering; try again shortly"),
  ).toBeTruthy();
  fail = false;
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await heading("Hugh Laurie")).toBeTruthy();
});
