// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Setting } from "./api/types";
import { json, setupApp, getSaid } from "./testkit";

const base: Omit<
  Setting,
  "key" | "label" | "group" | "type" | "value" | "source"
> = {
  secret: false,
  set: true,
  envVar: null,
  editable: true,
  clearable: false,
};

function fixture(): Setting[] {
  return [
    {
      ...base,
      key: "aiostreams_manifest_url",
      label: "AIOStreams manifest URL",
      group: "sources",
      type: "url",
      secret: true,
      value: null,
      source: "file",
    },
    {
      ...base,
      key: "tmdb_key",
      label: "TMDB key",
      group: "sources",
      type: "text",
      secret: true,
      value: null,
      source: "env",
      envVar: "MARQUEE_TMDB_KEY",
      editable: false,
    },
    {
      ...base,
      key: "omdb_key",
      label: "OMDb key",
      group: "sources",
      type: "text",
      secret: true,
      value: null,
      set: false,
      source: "default",
      clearable: true,
    },
    {
      ...base,
      key: "jellyfin_url",
      label: "Jellyfin URL",
      group: "media_server",
      type: "url",
      value: "http://jellyfin.example.test:8096",
      source: "file",
      clearable: true,
    },
    {
      ...base,
      key: "jellyfin_key",
      label: "Jellyfin key",
      group: "media_server",
      type: "text",
      secret: true,
      value: null,
      source: "file",
      clearable: true,
    },
    {
      ...base,
      key: "rescan_interval",
      label: "Rescan interval",
      group: "schedule",
      type: "duration",
      value: "30m",
      source: "default",
    },
    {
      ...base,
      key: "dry_run",
      label: "Dry run",
      group: "schedule",
      type: "boolean",
      value: true,
      source: "file",
    },
    {
      ...base,
      key: "torbox_max_active",
      label: "Torrents caching at once",
      group: "torbox",
      type: "integer",
      value: 2,
      source: "default",
    },
    {
      ...base,
      key: "default_movie_profile",
      label: "Default movie profile",
      group: "profiles",
      type: "profile",
      value: "default",
      source: "default",
    },
    {
      ...base,
      key: "movies_path",
      label: "Movies path",
      group: "paths",
      type: "path",
      value: "/media/movies",
      source: "file",
      editable: false,
    },
    {
      ...base,
      key: "listen",
      label: "Listen address",
      group: "server",
      type: "text",
      value: ":8080",
      source: "default",
      editable: false,
    },
  ];
}

const profile = (name: string) => ({
  name,
  qualities: ["WEBDL-1080p"],
  reject: [],
  prefer: [],
  sizeLimits: { minMb: 0, maxMb: 0 },
  audioLanguages: [],
  subtitleLanguages: [],
  rejectUpscaled: true,
  rejectRegraded: false,
  source: "file",
  isDefault: name === "default",
  titles: 0,
});

const profiles = {
  profiles: [profile("default"), profile("kids")],
  defaultMovieProfile: "default",
  defaultSeriesProfile: "default",
};

function service() {
  let list = fixture();
  const state = {
    patches: [] as Record<string, unknown>[],
    refuse: undefined as { key: string; message: string }[] | undefined,
    checks: [] as {
      id: string;
      name: string;
      status: string;
      message: string;
    }[],
    reverts: new Map<string, Partial<Setting>>(),
  };
  const handler = async (url: URL, init: Request) => {
    if (url.pathname === "/api/wall") return json({ items: [] });
    if (url.pathname === "/api/profiles") return json(profiles);
    if (url.pathname === "/api/health")
      return json({
        status: "ok",
        dryRun: false,
        checks: [],
        libraryTotals: {
          movies: { monitored: 0, onDisk: 0, total: 0 },
          episodes: { monitored: 0, onDisk: 0, total: 0 },
        },
        libraryProblems: [],
      });
    if (url.pathname !== "/api/settings") return json({ error: "nope" }, 404);
    if (init.method === "GET") return json({ settings: list });
    const patch = (await init.json()) as Record<string, unknown>;
    state.patches.push(patch);
    if (state.refuse)
      return json(
        {
          error: "Nothing was saved.",
          failures: state.refuse,
        },
        400,
      );
    list = list.map((s) => {
      if (!(s.key in patch)) return s;
      const v = patch[s.key];
      if (v === null)
        return { ...s, ...(state.reverts.get(s.key) ?? { source: "default" }) };
      if (s.secret)
        return { ...s, source: "saved", set: v !== "", value: null };
      return { ...s, value: v as Setting["value"], source: "saved" };
    });
    return json({ settings: list, checks: state.checks });
  };
  return { handler, state, set: (l: Setting[]) => (list = l) };
}

beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => {}));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.location.hash = "";
});

async function open(svc = service()) {
  const app = setupApp(svc.handler, "#/grid");
  fireEvent.click(await screen.findByRole("link", { name: "Settings" }));
  await screen.findByRole("heading", { name: "Sources" });
  return { ...app, svc };
}

const row = (label: string) =>
  screen.getByText(label, { selector: ".sg-label" }).closest(".sg-row")!;
// The library behind the page is a region of its own, so the group is looked for on the page.
const group = (name: string) =>
  within(screen.getByRole("main")).getByRole("region", { name });
const go = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${name}`) }));

test("a Settings link sits beside Activity and Health and opens a page with the five groups; close and Esc go back", async () => {
  setupApp(service().handler, "#/grid");
  const link = await screen.findByRole("link", { name: "Settings" });
  expect(link.getAttribute("href")).toBe("#/settings");
  expect(link.className).toBe(
    screen.getByRole("link", { name: "Activity" }).className,
  );

  fireEvent.click(link);
  await screen.findByRole("heading", { level: 1, name: "Settings" });
  const nav = screen.getByRole("navigation", { name: "Settings sections" });
  expect(
    within(nav)
      .getAllByRole("button")
      .map((b) => b.textContent),
  ).toEqual(["Sources", "Server", "Integrations", "Downloads", "Profiles"]);
  for (const name of [
    "Sources",
    "Server",
    "Integrations",
    "Downloads",
    "Profiles",
  ]) {
    go(name);
    expect(screen.getByRole("heading", { level: 2, name })).toBeTruthy();
    expect(
      within(nav).getByRole("button", { name }).getAttribute("aria-current"),
    ).toBe("page");
  }

  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
  await screen.findByRole("searchbox");
  await waitFor(() =>
    expect(screen.queryByRole("heading", { name: "Sources" })).toBeNull(),
  );

  fireEvent.click(screen.getByRole("link", { name: "Settings" }));
  await screen.findByRole("heading", { name: "Sources" });
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  await screen.findByRole("searchbox");
});

test("each setting shows its value, its source, a lock with the variable's name, and secrets only as set or not set", async () => {
  await open();

  const tmdb = row("TMDB key");
  expect(within(tmdb as HTMLElement).getByText("••••••")).toBeTruthy();
  expect(
    within(tmdb as HTMLElement).getByText(
      /Set by the server \(MARQUEE_TMDB_KEY\)/,
    ),
  ).toBeTruthy();
  expect(within(tmdb as HTMLElement).queryByRole("textbox")).toBeNull();
  expect(
    within(tmdb as HTMLElement).queryByRole("button", { name: /replace/i }),
  ).toBeNull();

  expect(
    within(row("OMDb key") as HTMLElement).getByText("Not set"),
  ).toBeTruthy();
  go("Downloads");
  expect(
    within(row("Rescan interval") as HTMLElement).getByText("Default"),
  ).toBeTruthy();
  go("Integrations");
  expect(
    within(row("Jellyfin URL") as HTMLElement).getByText("Config file"),
  ).toBeTruthy();

  go("Server");
  const movies = row("Movies path") as HTMLElement;
  expect(within(movies).getByText("/media/movies")).toBeTruthy();
  expect(within(movies).getByText(/set by the server$/i)).toBeTruthy();
  expect(within(movies).queryByRole("textbox")).toBeNull();
  expect(
    within(row("Listen address") as HTMLElement).getByText(
      /set by the server$/i,
    ),
  ).toBeTruthy();
  expect(
    within(group("Server")).queryByRole("button", { name: /save/i }),
  ).toBeNull();
});

test("saving a group sends only what changed, confirms with a toast, and shows the new value with source saved", async () => {
  const { svc } = await open();
  go("Downloads");

  const rescan = screen.getByLabelText("Rescan interval") as HTMLInputElement;
  expect(rescan.value).toBe("30m");
  fireEvent.change(rescan, { target: { value: "15m" } });
  fireEvent.click(screen.getByRole("button", { name: "Save Downloads" }));

  await screen.findByText(/Saved Downloads/);
  expect(svc.state.patches).toEqual([{ rescan_interval: "15m" }]);
  await waitFor(() =>
    expect(
      within(row("Rescan interval") as HTMLElement).getByText("Saved"),
    ).toBeTruthy(),
  );
  expect(
    (screen.getByLabelText("Rescan interval") as HTMLInputElement).value,
  ).toBe("15m");
});

test("a number and a switch are sent as a number and a boolean, a profile as its name", async () => {
  const { svc } = await open();
  go("Downloads");

  fireEvent.change(screen.getByLabelText("Torrents caching at once"), {
    target: { value: "4" },
  });
  fireEvent.click(screen.getByRole("checkbox", { name: "Dry run" }));
  fireEvent.click(screen.getByRole("button", { name: "Save Downloads" }));
  await screen.findByText(/Saved Downloads/);
  expect(svc.state.patches[0]).toEqual({
    torbox_max_active: 4,
    dry_run: false,
  });

  go("Profiles");
  fireEvent.change(screen.getByLabelText("Default movie profile"), {
    target: { value: "kids" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save Profiles" }));
  await waitFor(() => expect(svc.state.patches).toHaveLength(2));
  expect(svc.state.patches[1]).toEqual({ default_movie_profile: "kids" });
});

test("the toast also says whether a saved URL's check passed, or what it rejected", async () => {
  const svc = service();
  svc.state.checks = [
    { id: "jellyfin", name: "Jellyfin", status: "ok", message: "Reachable." },
  ];
  await open(svc);
  go("Integrations");

  fireEvent.change(screen.getByLabelText("Jellyfin URL"), {
    target: { value: "http://jellyfin.example.test:9000" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save Integrations" }));
  await screen.findByText(/Saved Integrations\. Jellyfin check passed\./);

  svc.state.checks = [
    {
      id: "jellyfin",
      name: "Jellyfin",
      status: "error",
      message: "Jellyfin refused the key.",
    },
  ];
  fireEvent.change(screen.getByLabelText("Jellyfin URL"), {
    target: { value: "http://jellyfin.example.test:9001" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save Integrations" }));
  await screen.findByText(/Jellyfin refused the key\./);
});

test("Revert on a saved value shows the file or default value and its source", async () => {
  const svc = service();
  svc.state.reverts.set("jellyfin_url", {
    source: "file",
    value: "http://jellyfin.example.test:8096",
  });
  svc.set(
    fixture().map((s) =>
      s.key === "jellyfin_url"
        ? { ...s, value: "http://elsewhere.example.test", source: "saved" }
        : s,
    ),
  );
  await open(svc);
  go("Integrations");

  const r = row("Jellyfin URL") as HTMLElement;
  expect(within(r).getByText("Saved")).toBeTruthy();
  fireEvent.click(
    within(r).getByRole("button", { name: "Revert Jellyfin URL" }),
  );

  await waitFor(() =>
    expect(
      within(row("Jellyfin URL") as HTMLElement).getByText("Config file"),
    ).toBeTruthy(),
  );
  expect(svc.state.patches).toEqual([{ jellyfin_url: null }]);
  expect(
    (screen.getByLabelText("Jellyfin URL") as HTMLInputElement).value,
  ).toBe("http://jellyfin.example.test:8096");
  go("Downloads");
  expect(
    within(row("Rescan interval") as HTMLElement).queryByRole("button", {
      name: /revert/i,
    }),
  ).toBeNull();
});

test("an invalid value shows its reason next to that setting and changes nothing else", async () => {
  const svc = service();
  svc.state.refuse = [
    { key: "rescan_interval", message: "Use a time such as 30m or 2h." },
  ];
  await open(svc);
  go("Downloads");

  fireEvent.change(screen.getByLabelText("Rescan interval"), {
    target: { value: "soon" },
  });
  fireEvent.change(screen.getByLabelText("Torrents caching at once"), {
    target: { value: "5" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save Downloads" }));

  const reason = await screen.findByText("Use a time such as 30m or 2h.");
  expect(row("Rescan interval").contains(reason)).toBe(true);
  const field = screen.getByLabelText("Rescan interval") as HTMLInputElement;
  expect(field.getAttribute("aria-invalid")).toBe("true");
  expect(field.getAttribute("aria-describedby")).toContain(reason.id);
  expect(field.value).toBe("soon");
  expect(
    (screen.getByLabelText("Torrents caching at once") as HTMLInputElement)
      .value,
  ).toBe("5");
  expect(
    within(row("Rescan interval") as HTMLElement).queryByText("Saved"),
  ).toBeNull();
});

test("a secret starts empty, offers Replace and Clear, and its typed value is gone once saved", async () => {
  const { svc } = await open();
  go("Integrations");

  const jf = row("Jellyfin key") as HTMLElement;
  expect(within(jf).queryByRole("textbox")).toBeNull();
  expect(within(jf).getByText("••••••")).toBeTruthy();
  expect(
    within(jf).getByRole("button", { name: "Clear Jellyfin key" }),
  ).toBeTruthy();
  fireEvent.click(
    within(jf).getByRole("button", { name: "Replace Jellyfin key" }),
  );

  const field = screen.getByLabelText("Jellyfin key") as HTMLInputElement;
  expect(field.value).toBe("");
  expect(field.type).toBe("password");
  fireEvent.change(field, { target: { value: "new-secret-key" } });
  fireEvent.click(screen.getByRole("button", { name: "Save Integrations" }));

  await screen.findByText(/Saved Integrations/);
  expect(svc.state.patches).toEqual([{ jellyfin_key: "new-secret-key" }]);
  await waitFor(() =>
    expect(screen.queryByLabelText("Jellyfin key")).toBeNull(),
  );
  expect(document.body.textContent).not.toContain("new-secret-key");
  expect(
    within(row("Jellyfin key") as HTMLElement).getByText("Saved").textContent,
  ).toBe("Saved");
});

test("Clear turns an optional secret off on save; the TMDB key and AIOStreams URL cannot be cleared", async () => {
  const { svc } = await open();

  const aio = row("AIOStreams manifest URL") as HTMLElement;
  expect(
    within(aio).getByRole("button", {
      name: "Replace AIOStreams manifest URL",
    }),
  ).toBeTruthy();
  expect(within(aio).queryByRole("button", { name: /^Clear/ })).toBeNull();

  go("Integrations");
  const jf = row("Jellyfin key") as HTMLElement;
  fireEvent.click(
    within(jf).getByRole("button", { name: "Clear Jellyfin key" }),
  );
  expect(within(jf).getByText(/will be cleared/i)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Save Integrations" }));
  await screen.findByText(/Saved Integrations/);
  expect(svc.state.patches).toEqual([{ jellyfin_key: "" }]);
});

test("an optional secret that is not set offers Add, and nothing to clear", async () => {
  await open();
  const omdb = row("OMDb key") as HTMLElement;
  expect(
    within(omdb).getByRole("button", { name: "Add OMDb key" }),
  ).toBeTruthy();
  expect(within(omdb).queryByRole("button", { name: /^Clear/ })).toBeNull();
});

test("closing with unsaved edits asks first; Keep editing stays, Discard leaves", async () => {
  await open();
  go("Downloads");
  fireEvent.change(screen.getByLabelText("Rescan interval"), {
    target: { value: "15m" },
  });

  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  const ask = await screen.findByRole("alertdialog", {
    name: /discard unsaved changes/i,
  });
  fireEvent.click(within(ask).getByRole("button", { name: "Keep editing" }));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(
    (screen.getByLabelText("Rescan interval") as HTMLInputElement).value,
  ).toBe("15m");

  fireEvent.keyDown(screen.getByLabelText("Rescan interval"), {
    key: "Escape",
  });
  const again = await screen.findByRole("alertdialog");
  fireEvent.keyDown(
    within(again).getByRole("button", { name: "Keep editing" }),
    {
      key: "Escape",
    },
  );
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(screen.getByRole("heading", { name: "Downloads" })).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  fireEvent.click(
    within(await screen.findByRole("alertdialog")).getByRole("button", {
      name: "Discard",
    }),
  );
  await screen.findByRole("searchbox");
});

test("an edit put back to its saved value is not unsaved, so the page closes without asking", async () => {
  await open();
  go("Downloads");
  const field = screen.getByLabelText("Rescan interval");
  fireEvent.change(field, { target: { value: "15m" } });
  fireEvent.change(field, { target: { value: "30m" } });
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  await screen.findByRole("searchbox");
});

test("every editable control is a labelled form control and the groups are named regions", async () => {
  await open();
  for (const [name, controls] of [
    ["Integrations", ["Jellyfin URL"]],
    ["Downloads", ["Rescan interval", "Torrents caching at once"]],
    ["Profiles", ["Default movie profile"]],
  ] as const) {
    go(name);
    expect(group(name)).toBeTruthy();
    for (const label of controls)
      expect(screen.getByLabelText(label)).toBeTruthy();
  }
  go("Downloads");
  expect(screen.getByRole("checkbox", { name: "Dry run" })).toBeTruthy();
  go("Sources");
  expect(group("Sources")).toBeTruthy();
});

test("a settings list that cannot be read says so and offers Try again", async () => {
  let down = true;
  const svc = service();
  setupApp((url, init) => {
    if (url.pathname === "/api/settings" && down)
      return json({ error: "marquee is busy" }, 500);
    return svc.handler(url, init);
  }, "#/settings");
  await screen.findByText("marquee is busy");
  down = false;
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await screen.findByRole("heading", { name: "Sources" });
});

test("browser Back with unsaved edits asks first and stays on the page; Discard then leaves", async () => {
  await open();
  go("Downloads");
  fireEvent.change(screen.getByLabelText("Rescan interval"), {
    target: { value: "15m" },
  });

  window.history.back();
  const ask = await screen.findByRole("alertdialog", {
    name: /discard unsaved changes/i,
  });
  await new Promise((r) => setTimeout(r, 50));
  expect(window.location.hash).toBe("#/settings");
  expect(screen.getByRole("heading", { name: "Downloads" })).toBeTruthy();
  expect(
    (screen.getByLabelText("Rescan interval") as HTMLInputElement).value,
  ).toBe("15m");

  fireEvent.click(within(ask).getByRole("button", { name: "Discard" }));
  await screen.findByRole("searchbox");
  await waitFor(() =>
    expect(screen.queryByRole("heading", { name: "Sources" })).toBeNull(),
  );
});

test("browser Back with nothing unsaved just leaves", async () => {
  await open();
  window.history.back();
  await screen.findByRole("searchbox");
  expect(screen.queryByRole("alertdialog")).toBeNull();
});

test("a reload or tab close with unsaved edits is guarded by the browser", async () => {
  await open();
  go("Downloads");
  const clean = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(clean);
  expect(clean.defaultPrevented).toBe(false);

  fireEvent.change(screen.getByLabelText("Rescan interval"), {
    target: { value: "15m" },
  });
  const guarded = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(guarded);
  expect(guarded.defaultPrevented).toBe(true);
});

test("text typed while a save is on its way is kept, not replaced by the saved value", async () => {
  const svc = service();
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  let sending = 0;
  setupApp(async (url, init) => {
    if (url.pathname === "/api/settings" && init.method === "PATCH") {
      sending++;
      await gate;
    }
    return svc.handler(url, init);
  }, "#/grid");
  fireEvent.click(await screen.findByRole("link", { name: "Settings" }));
  await screen.findByRole("heading", { name: "Sources" });
  go("Downloads");

  const field = screen.getByLabelText("Rescan interval") as HTMLInputElement;
  fireEvent.change(field, { target: { value: "15m" } });
  fireEvent.click(screen.getByRole("button", { name: "Save Downloads" }));
  await waitFor(() => expect(sending).toBe(1));
  fireEvent.change(field, { target: { value: "150m" } });
  release();

  await screen.findByText(/Saved Downloads/);
  expect(
    (screen.getByLabelText("Rescan interval") as HTMLInputElement).value,
  ).toBe("150m");
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  await screen.findByRole("alertdialog");
});

test("Keep editing puts focus back where it was, on the Close button or on the field", async () => {
  await open();
  go("Downloads");
  const field = screen.getByLabelText("Rescan interval");
  fireEvent.change(field, { target: { value: "15m" } });

  const close = screen.getByRole("button", { name: "Close" });
  close.focus();
  fireEvent.click(close);
  fireEvent.click(
    within(await screen.findByRole("alertdialog")).getByRole("button", {
      name: "Keep editing",
    }),
  );
  expect(document.activeElement).toBe(close);

  field.focus();
  fireEvent.keyDown(field, { key: "Escape" });
  fireEvent.keyDown(
    within(await screen.findByRole("alertdialog")).getByRole("button", {
      name: "Keep editing",
    }),
    { key: "Escape" },
  );
  expect(document.activeElement).toBe(field);
});

test("a typed address with unsaved edits asks first and stays; Discard then leaves for where it pointed", async () => {
  await open();
  go("Downloads");
  fireEvent.change(screen.getByLabelText("Rescan interval"), {
    target: { value: "15m" },
  });

  window.location.hash = "#/health";
  const ask = await screen.findByRole("alertdialog", {
    name: /discard unsaved changes/i,
  });
  await new Promise((r) => setTimeout(r, 50));
  expect(window.location.hash).toBe("#/settings");
  expect(screen.getByRole("heading", { name: "Downloads" })).toBeTruthy();

  fireEvent.click(within(ask).getByRole("button", { name: "Discard" }));
  await waitFor(() =>
    expect(screen.queryByRole("heading", { name: "Sources" })).toBeNull(),
  );
});

test("a missed step does not freeze routing: after Keep editing, Back with edits asks again", async () => {
  await open();
  go("Downloads");
  fireEvent.change(screen.getByLabelText("Rescan interval"), {
    target: { value: "15m" },
  });
  window.location.hash = "#/health";
  const ask = await screen.findByRole("alertdialog");
  fireEvent.click(within(ask).getByRole("button", { name: "Keep editing" }));

  window.history.back();
  await screen.findByRole("alertdialog");
  expect(window.location.hash).toBe("#/settings");
});

test("a second Back with the prompt open still returns focus to the edited field on Keep editing", async () => {
  await open();
  go("Downloads");
  const field = screen.getByLabelText("Rescan interval");
  fireEvent.change(field, { target: { value: "15m" } });
  field.focus();

  window.history.back();
  const ask = await screen.findByRole("alertdialog");
  await waitFor(() =>
    expect(document.activeElement).toBe(
      within(ask).getByRole("button", { name: "Keep editing" }),
    ),
  );
  await new Promise((r) => setTimeout(r, 50));

  window.history.back();
  await new Promise((r) => setTimeout(r, 50));
  expect(window.history.state).toMatchObject({ marquee: "page" });
  fireEvent.click(within(ask).getByRole("button", { name: "Keep editing" }));
  expect(document.activeElement).toBe(field);
});

test("the rail shows one group at a time and the Save bar appears only for a group with edits", async () => {
  await open();
  expect(screen.queryByRole("button", { name: /^Save/ })).toBeNull();
  expect(screen.queryByLabelText("Rescan interval")).toBeNull();

  go("Downloads");
  expect(screen.queryByRole("button", { name: "Save Downloads" })).toBeNull();
  fireEvent.change(screen.getByLabelText("Rescan interval"), {
    target: { value: "15m" },
  });
  expect(screen.getByRole("button", { name: "Save Downloads" })).toBeTruthy();
  expect(screen.getByText("Unsaved changes")).toBeTruthy();
  expect(
    within(
      screen.getByRole("navigation", { name: "Settings sections" }),
    ).getByRole("button", {
      name: "Downloads, unsaved changes",
    }),
  ).toBeTruthy();

  go("Integrations");
  expect(screen.queryByRole("button", { name: /^Save/ })).toBeNull();
  go("Downloads");
  expect(
    (screen.getByLabelText("Rescan interval") as HTMLInputElement).value,
  ).toBe("15m");

  fireEvent.change(screen.getByLabelText("Rescan interval"), {
    target: { value: "30m" },
  });
  expect(screen.queryByRole("button", { name: /^Save/ })).toBeNull();
});

test("search lists matching settings from every group by label, description and variable name; clearing it returns to the group", async () => {
  await open();
  const box = screen.getByRole("textbox", { name: "Search settings" });

  fireEvent.change(box, { target: { value: "jellyfin" } });
  expect(
    screen.getByRole("heading", { level: 2, name: "Search results" }),
  ).toBeTruthy();
  expect(
    screen.getByRole("heading", { level: 3, name: "Integrations" }),
  ).toBeTruthy();
  expect(row("Jellyfin URL")).toBeTruthy();
  expect(row("Jellyfin key")).toBeTruthy();
  expect(screen.queryByLabelText("Rescan interval")).toBeNull();

  fireEvent.change(box, { target: { value: "marquee_rescan" } });
  expect(row("Rescan interval")).toBeTruthy();
  expect(
    screen.getByRole("heading", { level: 3, name: "Downloads" }),
  ).toBeTruthy();
  expect(screen.queryByText("Jellyfin URL")).toBeNull();

  fireEvent.change(box, { target: { value: "checked" } });
  expect(row("Rescan interval")).toBeTruthy();

  fireEvent.change(box, { target: { value: "no such thing" } });
  expect(getSaid("status").textContent).toContain("No setting matches");

  fireEvent.change(box, { target: { value: "" } });
  expect(
    screen.getByRole("heading", { level: 2, name: "Sources" }),
  ).toBeTruthy();
});

test("a search result saves its whole group, even edits made before the search narrowed the rows", async () => {
  const { svc } = await open();
  go("Downloads");
  fireEvent.change(screen.getByLabelText("Torrents caching at once"), {
    target: { value: "5" },
  });
  fireEvent.change(screen.getByRole("textbox", { name: "Search settings" }), {
    target: { value: "rescan" },
  });
  fireEvent.change(screen.getByLabelText("Rescan interval"), {
    target: { value: "15m" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save Downloads" }));
  await screen.findByText(/Saved Downloads/);
  expect(svc.state.patches).toEqual([
    { torbox_max_active: 5, rescan_interval: "15m" },
  ]);
});

test("/ focuses the search from the page but not while typing in a field; Esc clears the search, a second Esc closes", async () => {
  await open();
  const box = screen.getByRole("textbox", { name: "Search settings" });

  fireEvent.keyDown(screen.getByRole("button", { name: "Close" }), {
    key: "/",
  });
  expect(document.activeElement).toBe(box);

  fireEvent.change(box, { target: { value: "rescan" } });
  const field = screen.getByLabelText("Rescan interval");
  field.focus();
  fireEvent.keyDown(field, { key: "/" });
  expect(document.activeElement).toBe(field);

  fireEvent.keyDown(field, { key: "Escape" });
  expect((box as HTMLInputElement).value).toBe("");
  expect(document.activeElement).toBe(box);
  expect(
    screen.getByRole("heading", { level: 2, name: "Sources" }),
  ).toBeTruthy();

  fireEvent.keyDown(box, { key: "Escape" });
  await screen.findByRole("searchbox");
});

test("a second Esc with unsaved edits still asks before closing", async () => {
  await open();
  go("Downloads");
  fireEvent.change(screen.getByLabelText("Rescan interval"), {
    target: { value: "15m" },
  });
  const box = screen.getByRole("textbox", { name: "Search settings" });
  fireEvent.change(box, { target: { value: "rescan" } });

  fireEvent.keyDown(box, { key: "Escape" });
  expect(screen.queryByRole("alertdialog")).toBeNull();
  fireEvent.keyDown(box, { key: "Escape" });
  expect(await screen.findByRole("alertdialog")).toBeTruthy();
});

test("every description names what its setting does", async () => {
  await open();
  for (const [name, label, text] of [
    ["Sources", "TMDB key", /titles, posters/],
    ["Downloads", "Dry run", /download nothing/],
    ["Server", "Movies path", /finished movies/],
  ] as const) {
    go(name);
    expect(row(label).textContent).toMatch(text);
  }
});
