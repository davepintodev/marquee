// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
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

const row = (name: string) => screen.getByRole("link", { name });

async function edit(name: string) {
  fireEvent.click(await screen.findByRole("link", { name }));
  return screen.findByRole("region", { name });
}

const order = (list: HTMLElement) =>
  within(list)
    .getAllByRole("listitem")
    .map((li) => li.getAttribute("data-value"));

const accepted = (page: HTMLElement) =>
  order(
    within(page).getByRole("list", { name: "Accepted qualities, best first" }),
  );

const chips = (page: HTMLElement, legend: string) => {
  const list = within(page).queryByRole("list", { name: legend });
  return list ? order(list) : [];
};

const ask = () => screen.findByRole("alertdialog");
const askDiscard = () =>
  screen.findByRole("group", { name: "Discard unsaved changes?" });

function type(page: HTMLElement, label: string, text: string) {
  const box = within(page).getByRole("combobox", { name: label });
  box.focus();
  fireEvent.focus(box);
  fireEvent.change(box, { target: { value: text } });
  fireEvent.keyDown(box, { key: "Enter" });
  return box;
}

const unsaved = () =>
  fireEvent.change(
    within(screen.getByRole("region", { name: "spare" })).getByLabelText(
      "Smallest size (MB)",
    ),
    { target: { value: "7" } },
  );

test("qualities and prefer chips are reordered by dragging their handle", async () => {
  await open();
  const page = await edit("kids");
  const rows = within(
    within(page).getByRole("list", { name: "Accepted qualities, best first" }),
  ).getAllByRole("listitem");
  rows.forEach((r, i) => {
    r.getBoundingClientRect = () =>
      ({ left: 0, right: 500, top: i * 40, bottom: i * 40 + 40 }) as DOMRect;
  });
  const handle = within(rows[2]).getByRole("button");
  fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientY: 100 });
  fireEvent.pointerMove(handle, { pointerId: 1, clientX: 10, clientY: 10 });
  fireEvent.pointerUp(handle, { pointerId: 1 });
  expect(accepted(page)).toEqual(["HDTV-720p", "WEBDL-1080p", "Bluray-720p"]);
  expect(screen.getByText("HDTV-720p moved to rank 1 of 3.")).toBeTruthy();

  type(page, "Add a prefer tag", "dts");
  const prefer = within(page).getByRole("list", {
    name: "Prefer tags, most wanted first",
  });
  const items = within(prefer).getAllByRole("listitem");
  items.forEach((r, i) => {
    r.getBoundingClientRect = () =>
      ({ left: i * 80, right: i * 80 + 80, top: 0, bottom: 30 }) as DOMRect;
  });
  const rank = within(items[1]).getByRole("button", { name: /^Move dts/ });
  fireEvent.pointerDown(rank, { button: 0, pointerId: 2, clientX: 100 });
  fireEvent.pointerMove(rank, { pointerId: 2, clientX: 5, clientY: 5 });
  fireEvent.pointerUp(rank, { pointerId: 2 });
  expect(chips(page, "Prefer tags, most wanted first")).toEqual(["dts", "dd+"]);
});

test("Esc on an open suggestion list closes only the list", async () => {
  await open();
  const page = await edit("kids");
  const box = within(page).getByRole("combobox", { name: "Add a reject tag" });
  box.focus();
  fireEvent.focus(box);
  fireEvent.change(box, { target: { value: "d" } });
  expect(box.getAttribute("aria-expanded")).toBe("true");
  fireEvent.keyDown(box, { key: "Escape" });
  expect(box.getAttribute("aria-expanded")).toBe("false");
  expect(screen.getByRole("region", { name: "kids" })).toBeTruthy();
});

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

test("a refused field shows its reason next to it in plain words", async () => {
  const svc = await open();
  svc.state.refuse = [
    { key: "qualities", message: "needs at least one quality" },
    { key: "sizeLimits.maxMb", message: "must not be negative" },
    { key: "audioLanguages", message: 'unknown language "xx"' },
  ];
  fireEvent.click(screen.getByRole("button", { name: "New profile" }));
  const page = await screen.findByRole("region", { name: "New profile" });
  fireEvent.change(within(page).getByLabelText("Name"), {
    target: { value: "odd" },
  });
  fireEvent.click(within(page).getByRole("button", { name: "Save profile" }));

  const quality = await within(page).findByText("Needs at least one quality");
  expect(quality.closest("fieldset")!.textContent).toContain("Qualities");
  expect(
    within(page)
      .getByLabelText("Largest size (MB)")
      .getAttribute("aria-invalid"),
  ).toBe("true");
  expect(within(page).getByText("Largest: Must not be negative")).toBeTruthy();
  expect(
    within(page).getByText('Unknown language "xx"').closest("fieldset")!
      .textContent,
  ).toContain("Audio languages");
  expect(screen.queryByText(/Saved profile/)).toBeNull();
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
