// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Profile, Setting } from "./api/types";
import { json, setupApp } from "./testkit";

const profile = (over: Partial<Profile>): Profile => ({
  name: "p",
  qualities: ["WEBDL-1080p"],
  reject: [],
  prefer: [],
  sizeLimits: { minMb: 0, maxMb: 0 },
  audioLanguages: [],
  subtitleLanguages: [],
  rejectUpscaled: true,
  rejectRegraded: false,
  source: "saved",
  isDefault: false,
  titles: 0,
  ...over,
});

const defaults: Setting[] = [
  {
    key: "default_movie_profile",
    label: "Default movie profile",
    group: "profiles",
    type: "profile",
    value: "tv-safe",
    source: "default",
    secret: false,
    set: true,
    envVar: null,
    editable: true,
    clearable: false,
  },
];

function service() {
  const state = {
    profiles: [
      profile({
        name: "kids",
        qualities: ["WEBDL-1080p", "Bluray-720p", "HDTV-720p"],
        reject: ["truehd"],
        prefer: ["dd+"],
        sizeLimits: { minMb: 100, maxMb: 4000 },
        audioLanguages: ["en"],
        subtitleLanguages: ["es"],
        titles: 3,
      }),
      profile({
        name: "spare",
        qualities: ["Bluray-1080p"],
      }),
      profile({
        name: "tv-safe",
        qualities: ["WEBDL-1080p"],
        source: "file",
        isDefault: true,
      }),
    ],
    writes: [] as { method: string; path: string; body: unknown }[],
    refuse: undefined as { key: string; message: string }[] | undefined,
  };
  const view = () => ({
    profiles: [...state.profiles].sort((a, b) => a.name.localeCompare(b.name)),
    defaultMovieProfile: "tv-safe",
    defaultSeriesProfile: "tv-safe",
  });
  const handler = async (url: URL, init: Request) => {
    if (url.pathname === "/api/wall") return json({ items: [] });
    if (url.pathname === "/api/settings") return json({ settings: defaults });
    if (url.pathname === "/api/profiles" && init.method === "GET")
      return json(view());
    const body = init.method === "DELETE" ? undefined : await init.json();
    state.writes.push({ method: init.method, path: url.pathname, body });
    if (state.refuse && init.method !== "DELETE")
      return json({ error: "Nothing was saved.", failures: state.refuse }, 400);
    if (url.pathname === "/api/profiles" && init.method === "POST") {
      const p = profile({ ...body, source: "saved" });
      state.profiles.push(p);
      return json(p, 201);
    }
    const name = decodeURIComponent(url.pathname.split("/").pop()!);
    const at = state.profiles.findIndex((p) => p.name === name);
    if (init.method === "PUT") {
      state.profiles[at] = {
        ...state.profiles[at],
        ...body,
        source: "saved",
      };
      return json(state.profiles[at]);
    }
    if (init.method === "DELETE") {
      const p = state.profiles[at];
      if (p.titles > 0 || p.isDefault)
        return json({ error: "It is in use." }, 409);
      state.profiles.splice(at, 1);
      return new Response(null, { status: 204 });
    }
    return json({ error: "nope" }, 404);
  };
  return { handler, state };
}

beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => {}));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.location.hash = "";
  window.history.replaceState(null, "", window.location.pathname);
});

async function open(svc = service()) {
  setupApp(svc.handler, "#/grid");
  fireEvent.click(await screen.findByRole("link", { name: "Settings" }));
  await screen.findByRole("heading", { name: "Sources" });
  fireEvent.click(screen.getByRole("button", { name: /^Profiles/ }));
  await screen.findByRole("heading", { level: 3, name: "Quality profiles" });
  return svc;
}

async function edit(name: string) {
  fireEvent.click(await screen.findByRole("link", { name }));
  return screen.findByRole("region", { name });
}

const askDiscard = () =>
  screen.findByRole("group", { name: "Discard unsaved changes?" });

const unsaved = () =>
  fireEvent.change(
    within(screen.getByRole("region", { name: "spare" })).getByLabelText(
      "Smallest size (MB)",
    ),
    { target: { value: "7" } },
  );

test("upscaled and regraded are switches on the profile page, saved through the profiles API", async () => {
  const svc = await open();
  const page = await edit("spare");
  const upscaled = within(page).getByRole("switch", {
    name: "Reject upscaled releases",
  }) as HTMLInputElement;
  const regraded = within(page).getByRole("switch", {
    name: "Reject regraded releases",
  }) as HTMLInputElement;
  expect([upscaled.checked, regraded.checked]).toEqual([true, false]);

  fireEvent.click(upscaled);
  fireEvent.click(regraded);
  fireEvent.click(within(page).getByRole("button", { name: "Save profile" }));
  await screen.findByText(/Saved profile spare/);
  expect(svc.state.writes[0]).toMatchObject({
    method: "PUT",
    path: "/api/profiles/spare",
    body: { rejectUpscaled: false, rejectRegraded: true },
  });
  const again = screen.getByRole("region", { name: "spare" });
  expect(
    (
      within(again).getByRole("switch", {
        name: "Reject regraded releases",
      }) as HTMLInputElement
    ).checked,
  ).toBe(true);
});

test("a profile used by titles says a change applies to future searches only, next to Save and in the toast", async () => {
  await open();
  const page = await edit("kids");
  fireEvent.change(within(page).getByLabelText("Largest size (MB)"), {
    target: { value: "5000" },
  });
  expect(page.querySelector(".pe-bar")!.textContent).toContain(
    "Applies to future searches only",
  );
  fireEvent.click(within(page).getByRole("button", { name: "Save profile" }));
  expect((await screen.findByText(/Saved profile kids/)).textContent).toContain(
    "future searches only",
  );
});

test("an unused profile does not claim the future-searches note", async () => {
  await open();
  const page = await edit("spare");
  unsaved();
  expect(page.textContent).not.toContain("future searches");
});

test("Close, a section tab and the search with unsaved edits ask first", async () => {
  await open();
  await edit("spare");
  unsaved();
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  fireEvent.click(
    within(await askDiscard()).getByRole("button", { name: "Keep editing" }),
  );

  fireEvent.click(screen.getByRole("button", { name: /^Downloads/ }));
  fireEvent.click(
    within(await askDiscard()).getByRole("button", { name: "Keep editing" }),
  );
  expect(screen.getByRole("region", { name: "spare" })).toBeTruthy();

  fireEvent.change(screen.getByRole("textbox", { name: "Search settings" }), {
    target: { value: "r" },
  });
  fireEvent.click(
    within(await askDiscard()).getByRole("button", { name: "Keep editing" }),
  );
  expect(
    (
      screen.getByRole("textbox", {
        name: "Search settings",
      }) as HTMLInputElement
    ).value,
  ).toBe("");

  fireEvent.click(screen.getByRole("button", { name: /^Downloads/ }));
  fireEvent.click(
    within(await askDiscard()).getByRole("button", { name: "Discard" }),
  );
  await screen.findByRole("heading", { level: 2, name: "Downloads" });
});

test("a reload with unsaved edits is warned about", async () => {
  await open();
  await edit("spare");
  unsaved();
  const e = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(e);
  expect(e.defaultPrevented).toBe(true);
});

test("every control on the page is a labelled button, switch or field, and there is no native select", async () => {
  await open();
  const page = await edit("kids");
  for (const b of within(page).getAllByRole("button"))
    expect(
      (b.getAttribute("aria-label") ?? b.textContent ?? "").trim(),
    ).not.toBe("");
  for (const s of within(page).getAllByRole("switch"))
    expect(s.getAttribute("aria-label")).toMatch(/^(Accept|Reject) /);
  expect(page.querySelector("select")).toBeNull();
  expect(page.querySelector(".bd-act")).toBeNull();
});
