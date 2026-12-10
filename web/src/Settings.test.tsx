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
