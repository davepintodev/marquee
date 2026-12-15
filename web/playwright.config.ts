import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "@playwright/test";

// Screenshots, recordings and traces stay out of the repo.
const out = process.env.MARQUEE_SHOTS_DIR ?? join(tmpdir(), "mrq-229-shots");
// Each worker starts its own servers (e2e/servers.ts), so a worker costs a
// browser plus up to four server processes: 4 fits CI's 4 cores and leaves
// most of a shared 12-core dev machine to its other work.
const workers = Number(process.env.MARQUEE_E2E_WORKERS) || 4;

export default defineConfig({
  testDir: "e2e",
  outputDir: join(out, "playwright"),
  workers,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["github"]] : "list",
  use: {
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
});
