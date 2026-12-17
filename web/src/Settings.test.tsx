// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Setting } from "./api/types";
import { json, setupApp } from "./testkit";

const rescan: Setting = {
  key: "rescan_interval",
  label: "Rescan interval",
  group: "schedule",
  type: "duration",
  value: "30m",
  source: "default",
  secret: false,
  set: true,
  envVar: null,
  editable: true,
  clearable: false,
};

beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => {}));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.location.hash = "";
});

test("text typed while a save is on its way is kept, not replaced by the saved value", async () => {
  let list = [rescan];
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  let sending = 0;
  setupApp(async (url, init) => {
    if (url.pathname !== "/api/settings") return json({ items: [] });
    if (init.method === "GET") return json({ settings: list });
    sending++;
    const patch = (await init.json()) as Record<string, string>;
    await gate;
    list = [{ ...rescan, value: patch.rescan_interval, source: "saved" }];
    return json({ settings: list, checks: [] });
  }, "#/grid");
  fireEvent.click(await screen.findByRole("link", { name: "Settings" }));
  fireEvent.click(await screen.findByRole("button", { name: /^Downloads/ }));

  const field = (await screen.findByLabelText(
    "Rescan interval",
  )) as HTMLInputElement;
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

const setting = (
  over: Partial<Setting> & Pick<Setting, "key" | "label" | "group">,
): Setting => ({
  type: "text",
  secret: false,
  value: "",
  set: true,
  source: "default",
  envVar: null,
  editable: true,
  clearable: false,
  ...over,
});

async function openSettings(list: Setting[]) {
  setupApp((url, init) => {
    if (url.pathname === "/api/settings" && init.method === "GET")
      return json({ settings: list });
    return json({ items: [] });
  }, "#/settings");
  await screen.findByRole("heading", { level: 1, name: "Settings" });
}

const row = (label: string) =>
  [...document.querySelectorAll<HTMLElement>(".sg-row")].find((r) =>
    [...r.querySelectorAll(".sg-label")].some((l) => l.textContent === label),
  );

test("each description names what its setting does", async () => {
  await openSettings([
    setting({
      key: "tmdb_key",
      label: "TMDB API key",
      group: "sources",
      secret: true,
      value: null,
    }),
    setting({
      key: "dry_run",
      label: "Dry run",
      group: "schedule",
      type: "boolean",
      value: false,
    }),
    setting({
      key: "movies_path",
      label: "Movies path",
      group: "paths",
      type: "path",
      editable: false,
      value: "/media/movies",
    }),
  ]);
  const search = screen.getByRole("textbox", { name: "Search settings" });
  for (const [label, text] of [
    ["TMDB API key", /titles, posters/],
    ["Dry run", /download nothing/],
    ["Movies path", /finished movies/],
  ] as const) {
    fireEvent.change(search, { target: { value: label } });
    await waitFor(() => expect(row(label)).toBeDefined());
    expect(row(label)?.textContent).toMatch(text);
  }
});

test("a second Esc with unsaved edits still asks before closing", async () => {
  await openSettings([
    setting({
      key: "rescan_interval",
      label: "Check library folders every",
      group: "schedule",
      type: "duration",
      value: "30m",
    }),
  ]);
  const search = screen.getByRole("textbox", { name: "Search settings" });
  fireEvent.change(search, { target: { value: "Check library folders" } });
  const field = (await screen.findByRole("textbox", {
    name: "Check library folders every",
  })) as HTMLInputElement;
  fireEvent.change(field, { target: { value: "15m" } });
  fireEvent.change(search, { target: { value: "check" } });
  fireEvent.keyDown(search, { key: "Escape" });
  expect(
    screen.queryByRole("group", { name: "Discard unsaved changes?" }),
  ).toBeNull();
  fireEvent.keyDown(search, { key: "Escape" });
  expect(
    await screen.findByRole("group", { name: "Discard unsaved changes?" }),
  ).toBeTruthy();
});

test("a marquee with no token has nothing to forget", async () => {
  await openSettings([
    setting({
      key: "api_token",
      label: "API token",
      group: "server",
      secret: true,
      value: null,
      editable: false,
    }),
  ]);
  fireEvent.click(screen.getByRole("button", { name: "Server" }));
  await screen.findByText("No API token is set.");
  expect(
    screen.queryByRole("button", { name: /forget on this device/i }),
  ).toBeNull();
});
