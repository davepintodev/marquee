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

test("the list shows each profile's use, and an opened profile shows its own page with every field, its source and how many titles use it", async () => {
  await open();
  expect(row("kids").textContent).toContain("Used by 3 titles");
  expect(row("kids").getAttribute("aria-describedby")).toBeTruthy();
  expect(row("kids").textContent).toContain("Saved");
  expect(row("tv-safe").textContent).toContain("Default for movies and series");
  expect(row("spare").textContent).toContain("Not used");

  const page = await edit("kids");
  expect(window.location.hash).toBe("#/settings/profile/kids");
  expect(screen.getByRole("link", { name: "Profiles" })).toBeTruthy();
  expect(
    screen.queryByRole("heading", { name: "Quality profiles" }),
  ).toBeNull();
  expect(accepted(page)).toEqual(["WEBDL-1080p", "Bluray-720p", "HDTV-720p"]);
  const off = order(
    within(page).getByRole("list", { name: "Qualities that are off" }),
  );
  expect(off).toContain("Remux-2160p");
  expect(off).not.toContain("WEBDL-1080p");
  expect(chips(page, "Reject tags")).toEqual(["truehd"]);
  expect(chips(page, "Prefer tags, most wanted first")).toEqual(["dd+"]);
  expect(chips(page, "Audio languages")).toEqual(["en"]);
  expect(chips(page, "Subtitle languages, best first")).toEqual(["es"]);
  expect(
    (within(page).getByLabelText("Smallest size (MB)") as HTMLInputElement)
      .value,
  ).toBe("100");
  expect(
    (within(page).getByLabelText("Largest size (MB)") as HTMLInputElement)
      .value,
  ).toBe("4000");
  expect(page.textContent).toContain("Used by 3 titles");
  expect(page.textContent).toContain("Saved");
  expect(page.querySelector("select")).toBeNull();
});

test("a profile page opens from its address and Back returns to the list", async () => {
  setupApp(service().handler, "#/settings/profile/spare");
  const page = await screen.findByRole("region", { name: "spare" });
  expect(accepted(page)).toEqual(["Bluray-1080p"]);
  fireEvent.click(screen.getByRole("link", { name: "Profiles" }));
  await screen.findByRole("heading", { level: 3, name: "Quality profiles" });
  expect(window.location.hash).toBe("#/settings");
});

test("qualities are ranked by keyboard on the handle and with Alt+arrows, and switched on and off", async () => {
  await open();
  const page = await edit("kids");
  const handle = within(page).getByRole("button", {
    name: "Move WEBDL-1080p, rank 1 of 3",
  });
  handle.focus();
  fireEvent.keyDown(handle, { key: "ArrowDown" });
  expect(accepted(page)).toEqual(["Bluray-720p", "WEBDL-1080p", "HDTV-720p"]);
  await waitFor(() =>
    expect(document.activeElement?.getAttribute("aria-label")).toBe(
      "Move WEBDL-1080p, rank 2 of 3",
    ),
  );
  expect(screen.getByText("WEBDL-1080p moved to rank 2 of 3.")).toBeTruthy();

  const sw = within(page).getByRole("switch", { name: "Accept HDTV-720p" });
  fireEvent.keyDown(sw, { key: "ArrowUp", altKey: true });
  expect(accepted(page)).toEqual(["Bluray-720p", "HDTV-720p", "WEBDL-1080p"]);

  fireEvent.click(
    within(page).getByRole("switch", { name: "Accept Bluray-720p" }),
  );
  expect(accepted(page)).toEqual(["HDTV-720p", "WEBDL-1080p"]);
  expect(
    order(within(page).getByRole("list", { name: "Qualities that are off" })),
  ).toContain("Bluray-720p");
  await waitFor(() =>
    expect(document.activeElement).toBe(
      within(page).getByRole("switch", { name: "Accept Bluray-720p" }),
    ),
  );
  fireEvent.click(
    within(page).getByRole("switch", { name: "Accept Remux-1080p" }),
  );
  expect(accepted(page)).toEqual(["HDTV-720p", "WEBDL-1080p", "Remux-1080p"]);
});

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

test("tags and languages are chips: typed and added with Enter or a suggestion, removed with × or Backspace, prefer ranked by keyboard", async () => {
  await open();
  const page = await edit("kids");

  const reject = type(page, "Add a reject tag", "dv-p");
  expect(chips(page, "Reject tags")).toEqual(["truehd", "dv-p7"]);
  expect((reject as HTMLInputElement).value).toBe("");
  fireEvent.change(reject, { target: { value: "nonsense" } });
  fireEvent.keyDown(reject, { key: "Enter" });
  expect(chips(page, "Reject tags")).toEqual(["truehd", "dv-p7"]);
  fireEvent.change(reject, { target: { value: "" } });
  fireEvent.keyDown(reject, { key: "Backspace" });
  expect(chips(page, "Reject tags")).toEqual(["truehd"]);
  fireEvent.click(within(page).getByRole("button", { name: "Remove truehd" }));
  expect(chips(page, "Reject tags")).toEqual([]);

  const prefer = within(page).getByRole("combobox", {
    name: "Add a prefer tag",
  });
  prefer.focus();
  fireEvent.focus(prefer);
  fireEvent.change(prefer, { target: { value: "hdr" } });
  expect(prefer.getAttribute("aria-expanded")).toBe("true");
  fireEvent.keyDown(prefer, { key: "ArrowDown" });
  const active = prefer.getAttribute("aria-activedescendant")!;
  const picked = document.getElementById(active)!.textContent;
  fireEvent.keyDown(prefer, { key: "Enter" });
  expect(chips(page, "Prefer tags, most wanted first")).toEqual([
    "dd+",
    picked,
  ]);
  const move = within(page).getByRole("button", {
    name: `Move ${picked}, rank 2 of 2`,
  });
  fireEvent.keyDown(move, { key: "ArrowLeft" });
  expect(chips(page, "Prefer tags, most wanted first")).toEqual([
    picked,
    "dd+",
  ]);

  const audio = within(page).getByRole("combobox", {
    name: "Add an audio language",
  });
  audio.focus();
  fireEvent.focus(audio);
  fireEvent.change(audio, { target: { value: "span" } });
  fireEvent.click(
    within(screen.getByRole("listbox", { name: "Audio languages suggestions" }))
      .getAllByRole("option")
      .find((o) => o.textContent?.startsWith("es"))!,
  );
  type(page, "Add an audio language", "es-MX");
  expect(chips(page, "Audio languages")).toEqual(["en", "es", "es-MX"]);
  const x = within(
    within(page).getByRole("list", { name: "Audio languages" }),
  ).getByRole("button", { name: "Remove es" });
  x.focus();
  fireEvent.keyDown(x, { key: "Backspace" });
  expect(chips(page, "Audio languages")).toEqual(["en", "es-MX"]);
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

test("a save shows a toast, sends the edited fields and the page shows the saved profile with the save bar gone", async () => {
  const svc = await open();
  const page = await edit("kids");
  expect(
    within(page).queryByRole("button", { name: "Save profile" }),
  ).toBeNull();
  fireEvent.click(
    within(page).getByRole("switch", { name: "Accept Bluray-720p" }),
  );
  type(page, "Add an audio language", "es-419");
  fireEvent.click(
    within(
      within(page).getByRole("list", {
        name: "Subtitle languages, best first",
      }),
    ).getByRole("button", { name: "Remove es" }),
  );
  fireEvent.change(within(page).getByLabelText("Smallest size (MB)"), {
    target: { value: "" },
  });
  fireEvent.change(within(page).getByLabelText("Largest size (MB)"), {
    target: { value: "6000" },
  });
  expect(page.textContent).toContain("Unsaved changes");
  fireEvent.click(within(page).getByRole("button", { name: "Save profile" }));

  await screen.findByText(/Saved profile kids/);
  expect(svc.state.writes).toEqual([
    {
      method: "PUT",
      path: "/api/profiles/kids",
      body: {
        qualities: ["WEBDL-1080p", "HDTV-720p"],
        reject: ["truehd"],
        prefer: ["dd+"],
        sizeLimits: { minMb: 0, maxMb: 6000 },
        audioLanguages: ["en", "es-419"],
        subtitleLanguages: [],
        rejectUpscaled: true,
        rejectRegraded: false,
      },
    },
  ]);
  const again = screen.getByRole("region", { name: "kids" });
  expect(accepted(again)).toEqual(["WEBDL-1080p", "HDTV-720p"]);
  expect(
    within(again).queryByRole("button", { name: "Save profile" }),
  ).toBeNull();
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

test("Discard in the save bar puts the saved values back", async () => {
  await open();
  const page = await edit("kids");
  fireEvent.click(
    within(page).getByRole("switch", { name: "Accept Bluray-720p" }),
  );
  fireEvent.click(within(page).getByRole("button", { name: "Discard" }));
  expect(accepted(page)).toEqual(["WEBDL-1080p", "Bluray-720p", "HDTV-720p"]);
  expect(
    within(page).queryByRole("button", { name: "Save profile" }),
  ).toBeNull();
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

test("New profile saves a new profile that then has its own page and can be chosen as a default", async () => {
  const svc = await open();
  fireEvent.click(screen.getByRole("button", { name: "New profile" }));
  const page = await screen.findByRole("region", { name: "New profile" });
  expect(window.location.hash).toBe("#/settings/new-profile");
  await waitFor(() =>
    expect(document.activeElement).toBe(within(page).getByLabelText("Name")),
  );
  fireEvent.change(within(page).getByLabelText("Name"), {
    target: { value: "anime" },
  });
  fireEvent.click(
    within(page).getByRole("switch", { name: "Accept Bluray-1080p" }),
  );
  fireEvent.click(within(page).getByRole("button", { name: "Save profile" }));

  await screen.findByText(/Saved profile anime/);
  expect(svc.state.writes[0]).toMatchObject({
    method: "POST",
    path: "/api/profiles",
    body: {
      name: "anime",
      qualities: ["Bluray-1080p"],
      rejectUpscaled: true,
      rejectRegraded: false,
    },
  });
  await screen.findByRole("region", { name: "anime" });
  expect(window.location.hash).toBe("#/settings/profile/anime");

  fireEvent.click(screen.getByRole("link", { name: "Profiles" }));
  await screen.findByRole("heading", { level: 3, name: "Quality profiles" });
  expect(row("anime")).toBeTruthy();
  const select = screen.getByLabelText("Default movie profile");
  expect(
    within(select)
      .getAllByRole("option")
      .map((o) => o.textContent),
  ).toContain("anime");
});

test("Delete is disabled with the reason for a profile in use or set as a default", async () => {
  await open();
  let page = await edit("kids");
  let del = within(page).getByRole("button", { name: "Delete profile" });
  expect(del.getAttribute("aria-disabled")).toBe("true");
  expect(del.getAttribute("aria-describedby")).toBeTruthy();
  expect(page.textContent).toContain(
    "Used by 3 titles, so it can’t be deleted",
  );
  fireEvent.click(del);
  expect(screen.queryByRole("alertdialog")).toBeNull();

  fireEvent.click(screen.getByRole("link", { name: "Profiles" }));
  page = await edit("tv-safe");
  expect(page.textContent).toContain("default for movies and series");
  expect(page.textContent).not.toContain("config file, so");
  del = within(page).getByRole("button", { name: "Delete profile" });
  expect(del.getAttribute("aria-disabled")).toBe("true");
});

test("an unused saved profile is deleted after confirming and the list shows without it", async () => {
  const svc = await open();
  const page = await edit("spare");
  fireEvent.click(within(page).getByRole("button", { name: "Delete profile" }));
  const confirm = await ask();
  expect(confirm.textContent).toContain("Delete spare?");
  fireEvent.click(within(confirm).getByRole("button", { name: "Keep it" }));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  await waitFor(() =>
    expect(document.activeElement).toBe(
      within(page).getByRole("button", { name: "Delete profile" }),
    ),
  );
  expect(svc.state.writes).toEqual([]);

  fireEvent.click(within(page).getByRole("button", { name: "Delete profile" }));
  fireEvent.click(within(await ask()).getByRole("button", { name: "Delete" }));
  await screen.findByText(/Deleted profile spare/);
  expect(svc.state.writes).toEqual([
    { method: "DELETE", path: "/api/profiles/spare", body: undefined },
  ]);
  await screen.findByRole("heading", { level: 3, name: "Quality profiles" });
  expect(screen.queryByRole("link", { name: "spare" })).toBeNull();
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

test("a size that is not a whole number is refused in words before anything is sent", async () => {
  const svc = await open();
  const page = await edit("kids");
  fireEvent.change(within(page).getByLabelText("Smallest size (MB)"), {
    target: { value: "big" },
  });
  fireEvent.click(within(page).getByRole("button", { name: "Save profile" }));
  expect(
    await within(page).findByText(
      "Smallest: Enter a whole number of megabytes, or leave it empty",
    ),
  ).toBeTruthy();
  expect(svc.state.writes).toEqual([]);
});

test("the breadcrumb with unsaved edits asks first; Keep editing keeps them and Discard returns to the list", async () => {
  await open();
  await edit("spare");
  unsaved();
  expect(
    screen.getByRole("button", { name: /^Profiles.*unsaved changes/ }),
  ).toBeTruthy();
  const crumb = screen.getByRole("link", { name: "Profiles" });
  crumb.focus();
  fireEvent.click(crumb);
  const q = await askDiscard();
  expect(q.textContent).toContain("Discard unsaved changes?");
  fireEvent.click(within(q).getByRole("button", { name: "Keep editing" }));
  expect(
    (
      within(screen.getByRole("region", { name: "spare" })).getByLabelText(
        "Smallest size (MB)",
      ) as HTMLInputElement
    ).value,
  ).toBe("7");
  await waitFor(() => expect(document.activeElement).toBe(crumb));

  fireEvent.click(crumb);
  fireEvent.click(
    within(await askDiscard()).getByRole("button", { name: "Discard" }),
  );
  await screen.findByRole("heading", { level: 3, name: "Quality profiles" });
  await waitFor(() => expect(document.activeElement).toBe(row("spare")));
  expect(screen.queryByRole("button", { name: /unsaved changes/ })).toBeNull();
});

test("Esc on a clean profile page returns to the list; with edits it asks, and Esc again keeps editing", async () => {
  await open();
  await edit("spare");
  fireEvent.keyDown(document.body, { key: "Escape" });
  await screen.findByRole("heading", { level: 3, name: "Quality profiles" });
  expect(screen.getByRole("heading", { name: "Settings" })).toBeTruthy();

  await edit("spare");
  unsaved();
  const field = within(
    screen.getByRole("region", { name: "spare" }),
  ).getByLabelText("Smallest size (MB)");
  field.focus();
  fireEvent.keyDown(document.body, { key: "Escape" });
  await askDiscard();
  fireEvent.keyDown(document.body, { key: "Escape" });
  await waitFor(() =>
    expect(
      screen.queryByRole("group", { name: "Discard unsaved changes?" }),
    ).toBeNull(),
  );
  expect(screen.getByRole("region", { name: "spare" })).toBeTruthy();
  await waitFor(() => expect(document.activeElement).toBe(field));
});

test("browser Back and a typed address with unsaved edits ask first and keep the page", async () => {
  await open();
  await edit("spare");
  unsaved();
  window.history.back();
  await askDiscard();
  fireEvent.click(
    within(
      screen.getByRole("group", { name: "Discard unsaved changes?" }),
    ).getByRole("button", {
      name: "Keep editing",
    }),
  );
  await waitFor(() =>
    expect(window.location.hash).toBe("#/settings/profile/spare"),
  );
  expect(screen.getByRole("region", { name: "spare" })).toBeTruthy();

  window.location.hash = "#/settings/profile/kids";
  await askDiscard();
  fireEvent.click(
    within(
      screen.getByRole("group", { name: "Discard unsaved changes?" }),
    ).getByRole("button", {
      name: "Discard",
    }),
  );
  await screen.findByRole("region", { name: "kids" });

  const kids = screen.getByRole("region", { name: "kids" });
  fireEvent.change(within(kids).getByLabelText("Smallest size (MB)"), {
    target: { value: "9" },
  });
  window.location.hash = "#/activity";
  await askDiscard();
  expect(screen.getByRole("region", { name: "kids" })).toBeTruthy();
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
