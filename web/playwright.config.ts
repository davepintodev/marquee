import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "@playwright/test";
import { servers } from "./e2e/servers";

// Screenshots, recordings and traces stay out of the repo.
const out = process.env.MARQUEE_SHOTS_DIR ?? join(tmpdir(), "mrq-229-shots");
// Playwright SIGKILLs a server unless told otherwise, and smokeserve then
// leaves its temp folder behind.
const gracefulShutdown = { signal: "SIGTERM", timeout: 10_000 } as const;
const health = (listen: string) => `http://${listen}/api/health`;

export default defineConfig({
  testDir: "e2e",
  outputDir: join(out, "playwright"),
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["github"]] : "list",
  use: {
    baseURL: `http://${servers.fake}`,
    colorScheme: "dark",
    trace: "on-first-retry",
    video: process.env.MARQUEE_RECORD
      ? { mode: "on", size: { width: 1280, height: 720 } }
      : "off",
  },
  metadata: { shots: out },
  projects: [
    {
      name: "desktop",
      testIgnore: "phone.spec.ts",
      use: { viewport: { width: 1280, height: 800 } },
    },
    {
      name: "mobile",
      testMatch: ["smoke.spec.ts", "phone.spec.ts"],
      use: { viewport: { width: 390, height: 844 } },
    },
  ],
  webServer: [
    {
      command: "../bin/marquee --fake",
      env: { MARQUEE_LISTEN: servers.fake },
      url: health(servers.fake),
      reuseExistingServer: false,
      timeout: 30_000,
      gracefulShutdown,
    },
    {
      command: "../bin/marquee --fake",
      env: { MARQUEE_LISTEN: servers.locked, MARQUEE_API_TOKEN: servers.token },
      url: `http://${servers.locked}/`,
      reuseExistingServer: false,
      timeout: 30_000,
      gracefulShutdown,
    },
    // TorBox's settings and Health check only show with TorBox configured.
    {
      command: "../bin/marquee --fake",
      env: { MARQUEE_LISTEN: servers.torbox, MARQUEE_FAKE_TORBOX: "1" },
      url: health(servers.torbox),
      reuseExistingServer: false,
      timeout: 30_000,
      gracefulShutdown,
    },
    // The real service with TMDB, AIOStreams, the debrid file server, TorBox,
    // Jellyfin and subfit faked.
    {
      command: `../bin/smokeserve --listen ${servers.real}`,
      url: `http://${servers.real}/`,
      reuseExistingServer: false,
      timeout: 60_000,
      gracefulShutdown,
    },
  ],
});
