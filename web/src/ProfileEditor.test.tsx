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
  fireEvent.click(await screen.findByRole("button", { name: `Edit ${name}` }));
  return screen.findByRole("group", { name: `Editing ${name}` });
}

const order = (list: HTMLElement) =>
  within(list)
    .getAllByRole("listitem")
    .map((li) => li.getAttribute("data-value"));

test("an opened profile shows its fields in order, its source and how many titles use it", async () => {
  await open();
  const row = screen
    .getByText("kids", { selector: ".sg-label" })
    .closest("li")!;
  expect(row.textContent).toContain("Saved");
  expect(row.textContent).toContain("Used by 3 titles");
  expect(
    screen.getByText("tv-safe", { selector: ".sg-label" }).closest("li")!
      .textContent,
  ).toContain("Default for movies and series");

  const ed = await edit("kids");
  expect(
    order(within(ed).getByRole("list", { name: "Qualities, best first" })),
  ).toEqual(["WEBDL-1080p", "Bluray-720p", "HDTV-720p"]);
  expect(order(within(ed).getByRole("list", { name: "Reject tags" }))).toEqual([
    "truehd",
  ]);
  expect(
    order(
      within(ed).getByRole("list", { name: "Prefer tags, most wanted first" }),
    ),
  ).toEqual(["dd+"]);
  expect(
    order(within(ed).getByRole("list", { name: "Audio languages" })),
  ).toEqual(["en"]);
  expect(
    order(
      within(ed).getByRole("list", {
        name: "Subtitle languages, best first",
      }),
    ),
  ).toEqual(["es"]);
  expect(
    (within(ed).getByLabelText("Smallest size (MB)") as HTMLInputElement).value,
  ).toBe("100");
  expect(
    (within(ed).getByLabelText("Largest size (MB)") as HTMLInputElement).value,
  ).toBe("4000");
  expect(ed.textContent).toContain("Used by 3 titles");
});

test("qualities are reordered by the keyboard buttons, tags and languages edited, and a save shows a toast and the saved profile", async () => {
  const svc = await open();
  const ed = await edit("kids");
  const q = within(ed).getByRole("list", { name: "Qualities, best first" });

  const down = within(q).getByRole("button", { name: "Move WEBDL-1080p down" });
  down.focus();
  fireEvent.click(down);
  expect(order(q)).toEqual(["Bluray-720p", "WEBDL-1080p", "HDTV-720p"]);
  await waitFor(() =>
    expect(document.activeElement).toBe(
      within(q).getByRole("button", { name: "Move WEBDL-1080p down" }),
    ),
  );
  expect(screen.getByText(/WEBDL-1080p moved to position 2 of 3/)).toBeTruthy();
  fireEvent.click(within(q).getByRole("button", { name: "Move HDTV-720p up" }));
  expect(order(q)).toEqual(["Bluray-720p", "HDTV-720p", "WEBDL-1080p"]);
  fireEvent.click(
    within(q).getByRole("button", { name: "Remove Bluray-720p" }),
  );
  fireEvent.change(within(ed).getByLabelText("Add a quality"), {
    target: { value: "Remux-1080p" },
  });
  fireEvent.click(within(ed).getByRole("button", { name: "Add quality" }));
  expect(order(q)).toEqual(["HDTV-720p", "WEBDL-1080p", "Remux-1080p"]);

  const reject = within(ed).getByRole("list", { name: "Reject tags" });
  fireEvent.click(
    within(reject).getByRole("button", { name: "Remove truehd" }),
  );
  fireEvent.change(within(ed).getByLabelText("Add a reject tag"), {
    target: { value: "dv-p7" },
  });
  fireEvent.click(within(ed).getByRole("button", { name: "Add reject tag" }));
  expect(order(reject)).toEqual(["dv-p7"]);

  const audio = within(ed).getByLabelText("Add an audio language");
  fireEvent.change(audio, { target: { value: "es-419" } });
  fireEvent.keyDown(audio, { key: "Enter" });
  const subs = within(ed).getByRole("list", {
    name: "Subtitle languages, best first",
  });
  fireEvent.click(within(subs).getByRole("button", { name: "Remove es" }));

  fireEvent.change(within(ed).getByLabelText("Smallest size (MB)"), {
    target: { value: "0" },
  });
  fireEvent.change(within(ed).getByLabelText("Largest size (MB)"), {
    target: { value: "6000" },
  });
  fireEvent.click(within(ed).getByRole("button", { name: "Save profile" }));

  await screen.findByText(/Saved profile kids/);
  expect(svc.state.writes).toEqual([
    {
      method: "PUT",
      path: "/api/profiles/kids",
      body: {
        qualities: ["HDTV-720p", "WEBDL-1080p", "Remux-1080p"],
        reject: ["dv-p7"],
        prefer: ["dd+"],
        sizeLimits: { minMb: 0, maxMb: 6000 },
        audioLanguages: ["en", "es-419"],
        subtitleLanguages: [],
      },
    },
  ]);
  const again = screen.getByRole("group", { name: "Editing kids" });
  expect(
    order(within(again).getByRole("list", { name: "Qualities, best first" })),
  ).toEqual(["HDTV-720p", "WEBDL-1080p", "Remux-1080p"]);
  expect(
    within(again).queryByRole("button", { name: "Save profile" }),
  ).toBeNull();
});

test("qualities are reordered by dragging", async () => {
  await open();
  const ed = await edit("kids");
  const q = within(ed).getByRole("list", { name: "Qualities, best first" });
  const items = within(q).getAllByRole("listitem");
  fireEvent.dragStart(items[2]);
  fireEvent.dragOver(items[0]);
  fireEvent.drop(items[0]);
  fireEvent.dragEnd(items[2]);
  expect(order(q)).toEqual(["HDTV-720p", "WEBDL-1080p", "Bluray-720p"]);
});

test("a profile used by titles says a change applies to future searches only, in the editor and the toast", async () => {
  await open();
  const ed = await edit("kids");
  expect(ed.textContent).toContain("applies to future searches only");
  fireEvent.change(within(ed).getByLabelText("Largest size (MB)"), {
    target: { value: "5000" },
  });
  fireEvent.click(within(ed).getByRole("button", { name: "Save profile" }));
  expect((await screen.findByText(/Saved profile kids/)).textContent).toContain(
    "future searches only",
  );
});

test("an unused profile does not claim the future-searches note", async () => {
  await open();
  const ed = await edit("spare");
  expect(ed.textContent).not.toContain("future searches");
});

test("Add profile saves a new profile that can then be chosen as a default", async () => {
  const svc = await open();
  fireEvent.click(screen.getByRole("button", { name: "Add profile" }));
  const ed = await screen.findByRole("group", { name: "New profile" });
  fireEvent.change(within(ed).getByLabelText("Name"), {
    target: { value: "anime" },
  });
  fireEvent.change(within(ed).getByLabelText("Add a quality"), {
    target: { value: "Bluray-1080p" },
  });
  fireEvent.click(within(ed).getByRole("button", { name: "Add quality" }));
  fireEvent.click(within(ed).getByRole("button", { name: "Save profile" }));

  await screen.findByText(/Saved profile anime/);
  expect(svc.state.writes[0]).toMatchObject({
    method: "POST",
    path: "/api/profiles",
    body: { name: "anime", qualities: ["Bluray-1080p"] },
  });
  expect(
    screen.getByText("anime", { selector: ".sg-label" }).closest("li"),
  ).toBeTruthy();
  const select = screen.getByLabelText("Default movie profile");
  expect(
    within(select)
      .getAllByRole("option")
      .map((o) => o.textContent),
  ).toContain("anime");
});

test("Delete is disabled with the reason for a profile in use or set as a default, and for one that is not saved", async () => {
  await open();
  let ed = await edit("kids");
  let del = within(ed).getByRole("button", { name: "Delete profile" });
  expect(del.getAttribute("aria-disabled")).toBe("true");
  expect(del.getAttribute("aria-describedby")).toBeTruthy();
  expect(ed.textContent).toContain("Used by 3 titles, so it can’t be deleted");
  fireEvent.click(del);
  expect(screen.queryByRole("alertdialog")).toBeNull();

  fireEvent.click(within(ed).getByRole("button", { name: "Close editor" }));
  ed = await edit("tv-safe");
  expect(ed.textContent).toContain("default for movies and series");
  expect(ed.textContent).toContain("comes from the config file");
  del = within(ed).getByRole("button", { name: "Delete profile" });
  expect(del.getAttribute("aria-disabled")).toBe("true");
});

test("an unused saved profile is deleted after confirming", async () => {
  const svc = await open();
  const ed = await edit("spare");
  const del = within(ed).getByRole("button", { name: "Delete profile" });
  del.focus();
  fireEvent.click(del);
  const ask = await screen.findByRole("alertdialog");
  expect(ask.textContent).toContain("Delete spare?");
  expect(svc.state.writes).toEqual([]);
  fireEvent.click(within(ask).getByRole("button", { name: "Keep it" }));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  await waitFor(() =>
    expect(document.activeElement).toBe(
      within(ed).getByRole("button", { name: "Delete profile" }),
    ),
  );

  fireEvent.click(within(ed).getByRole("button", { name: "Delete profile" }));
  fireEvent.click(
    within(await screen.findByRole("alertdialog")).getByRole("button", {
      name: "Delete",
    }),
  );
  await screen.findByText(/Deleted profile spare/);
  expect(svc.state.writes).toEqual([
    { method: "DELETE", path: "/api/profiles/spare", body: undefined },
  ]);
  expect(screen.queryByText("spare", { selector: ".sg-label" })).toBeNull();
  expect(screen.queryByRole("group", { name: "Editing spare" })).toBeNull();
});

test("a refused field shows its reason next to it in plain words", async () => {
  const svc = await open();
  svc.state.refuse = [
    { key: "qualities", message: "needs at least one quality" },
    { key: "sizeLimits.maxMb", message: "must not be negative" },
    { key: "audioLanguages", message: 'unknown language "xx"' },
  ];
  fireEvent.click(screen.getByRole("button", { name: "Add profile" }));
  const ed = await screen.findByRole("group", { name: "New profile" });
  fireEvent.change(within(ed).getByLabelText("Name"), {
    target: { value: "odd" },
  });
  fireEvent.click(within(ed).getByRole("button", { name: "Save profile" }));

  const quality = await within(ed).findByText("Needs at least one quality");
  expect(quality.closest("fieldset")!.textContent).toContain("Qualities");
  expect(
    within(ed).getByLabelText("Largest size (MB)").getAttribute("aria-invalid"),
  ).toBe("true");
  expect(within(ed).getByText("Must not be negative")).toBeTruthy();
  expect(
    within(ed).getByText('Unknown language "xx"').closest("fieldset")!
      .textContent,
  ).toContain("Audio languages");
  expect(screen.queryByText(/Saved profile/)).toBeNull();
});

test("a size that is not a whole number is refused in words before anything is sent", async () => {
  const svc = await open();
  const ed = await edit("kids");
  fireEvent.change(within(ed).getByLabelText("Smallest size (MB)"), {
    target: { value: "big" },
  });
  fireEvent.click(within(ed).getByRole("button", { name: "Save profile" }));
  expect(
    await within(ed).findByText(
      "Enter a whole number of megabytes, or 0 for no limit",
    ),
  ).toBeTruthy();
  expect(svc.state.writes).toEqual([]);
});

test("closing the editor with unsaved edits asks whether to discard them", async () => {
  await open();
  const ed = await edit("kids");
  fireEvent.change(within(ed).getByLabelText("Largest size (MB)"), {
    target: { value: "1" },
  });
  const close = within(ed).getByRole("button", { name: "Close editor" });
  close.focus();
  fireEvent.click(close);
  const ask = await screen.findByRole("alertdialog");
  expect(ask.textContent).toContain("Discard unsaved changes?");
  fireEvent.click(within(ask).getByRole("button", { name: "Keep editing" }));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(close));
  expect(
    (within(ed).getByLabelText("Largest size (MB)") as HTMLInputElement).value,
  ).toBe("1");

  fireEvent.click(within(ed).getByRole("button", { name: "Close editor" }));
  fireEvent.click(
    within(await screen.findByRole("alertdialog")).getByRole("button", {
      name: "Discard",
    }),
  );
  expect(screen.queryByRole("group", { name: "Editing kids" })).toBeNull();
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Edit kids" }),
    ),
  );
});

test("Esc closes only the editor, then asks before leaving the page with unsaved edits", async () => {
  await open();
  const ed = await edit("spare");
  fireEvent.keyDown(document.body, { key: "Escape" });
  await waitFor(() =>
    expect(screen.queryByRole("group", { name: "Editing spare" })).toBeNull(),
  );
  expect(screen.getByRole("heading", { name: "Settings" })).toBeTruthy();
  expect(ed.isConnected).toBe(false);

  const again = await edit("spare");
  fireEvent.change(within(again).getByLabelText("Smallest size (MB)"), {
    target: { value: "7" },
  });
  fireEvent.keyDown(document.body, { key: "Escape" });
  expect(await screen.findByRole("alertdialog")).toBeTruthy();
  fireEvent.keyDown(document.body, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(screen.getByRole("group", { name: "Editing spare" })).toBeTruthy();
});

test("leaving the page with unsaved profile edits asks, and the Profiles tab is marked", async () => {
  await open();
  const ed = await edit("spare");
  fireEvent.change(within(ed).getByLabelText("Smallest size (MB)"), {
    target: { value: "7" },
  });
  expect(
    screen.getByRole("button", { name: /^Profiles.*unsaved changes/ }),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  const ask = await screen.findByRole("alertdialog");
  expect(ask.textContent).toContain("Discard unsaved changes?");
});

test("every control of the editor is a labelled button or field", async () => {
  await open();
  const ed = await edit("kids");
  for (const b of within(ed).getAllByRole("button"))
    expect(
      (b.getAttribute("aria-label") ?? b.textContent ?? "").trim(),
    ).not.toBe("");
  const first = within(ed).getByRole("button", { name: "Move WEBDL-1080p up" });
  expect(first.getAttribute("aria-disabled")).toBe("true");
});

test("Esc on the discard prompt keeps editing and puts focus back where it was", async () => {
  await open();
  const ed = await edit("spare");
  const field = within(ed).getByLabelText("Smallest size (MB)");
  fireEvent.change(field, { target: { value: "7" } });
  (field as HTMLInputElement).focus();
  fireEvent.keyDown(document.body, { key: "Escape" });
  await screen.findByRole("alertdialog");
  fireEvent.keyDown(document.body, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(field));
});

test("switching section with unsaved profile edits asks first, and keeps them on Keep editing", async () => {
  await open();
  const ed = await edit("spare");
  fireEvent.change(within(ed).getByLabelText("Smallest size (MB)"), {
    target: { value: "7" },
  });
  const tab = screen.getByRole("button", { name: /^Downloads/ });
  tab.focus();
  fireEvent.click(tab);
  const ask = await screen.findByRole("alertdialog");
  expect(ask.textContent).toContain("Discard unsaved changes?");
  expect(
    screen.getByRole("heading", { level: 2, name: "Profiles" }),
  ).toBeTruthy();
  fireEvent.click(within(ask).getByRole("button", { name: "Keep editing" }));
  expect(
    (
      within(
        screen.getByRole("group", { name: "Editing spare" }),
      ).getByLabelText("Smallest size (MB)") as HTMLInputElement
    ).value,
  ).toBe("7");
  await waitFor(() => expect(document.activeElement).toBe(tab));

  fireEvent.click(tab);
  fireEvent.click(
    within(await screen.findByRole("alertdialog")).getByRole("button", {
      name: "Discard",
    }),
  );
  await screen.findByRole("heading", { level: 2, name: "Downloads" });
  expect(screen.getByRole("heading", { name: "Settings" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: /unsaved changes/ })).toBeNull();
});

test("searching with unsaved profile edits asks first", async () => {
  await open();
  const ed = await edit("spare");
  fireEvent.change(within(ed).getByLabelText("Smallest size (MB)"), {
    target: { value: "7" },
  });
  fireEvent.change(screen.getByRole("textbox", { name: "Search settings" }), {
    target: { value: "r" },
  });
  const ask = await screen.findByRole("alertdialog");
  fireEvent.click(within(ask).getByRole("button", { name: "Keep editing" }));
  expect(
    (
      screen.getByRole("textbox", {
        name: "Search settings",
      }) as HTMLInputElement
    ).value,
  ).toBe("");
  expect(screen.getByRole("group", { name: "Editing spare" })).toBeTruthy();
});
