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
  await screen.findByRole("group");
});

test("a missed step does not freeze routing: after Keep editing, Back with edits asks again", async () => {
  await open();
  go("Downloads");
  fireEvent.change(screen.getByLabelText("Rescan interval"), {
    target: { value: "15m" },
  });
  window.location.hash = "#/health";
  const ask = await screen.findByRole("group");
  fireEvent.click(within(ask).getByRole("button", { name: "Keep editing" }));

  window.history.back();
  await screen.findByRole("group");
  expect(window.location.hash).toBe("#/settings");
});

test("a second Back with the prompt open still returns focus to the edited field on Keep editing", async () => {
  await open();
  go("Downloads");
  const field = screen.getByLabelText("Rescan interval");
  fireEvent.change(field, { target: { value: "15m" } });
  field.focus();

  window.history.back();
  const ask = await screen.findByRole("group");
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

test("a second Esc with unsaved edits still asks before closing", async () => {
  await open();
  go("Downloads");
  fireEvent.change(screen.getByLabelText("Rescan interval"), {
    target: { value: "15m" },
  });
  const box = screen.getByRole("textbox", { name: "Search settings" });
  fireEvent.change(box, { target: { value: "rescan" } });

  fireEvent.keyDown(box, { key: "Escape" });
  expect(screen.queryByRole("group")).toBeNull();
  fireEvent.keyDown(box, { key: "Escape" });
  expect(await screen.findByRole("group")).toBeTruthy();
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
