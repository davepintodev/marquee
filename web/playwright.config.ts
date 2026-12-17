import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "@playwright/test";
import { workerCount } from "./e2e/servers";

// Screenshots, recordings and traces stay out of the repo.
const out = process.env.MARQUEE_SHOTS_DIR ?? join(tmpdir(), "mrq-229-shots");

export default defineConfig({
  testDir: "e2e",
  outputDir: join(out, "playwright"),
  workers: workerCount(),
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["github"]] : "list",
  use: {
    colorScheme: "dark",
    // A fold or dialog animation can move a button between mousedown and
    // mouseup under parallel load; the specs that check motion ask for it.
    reducedMotion: "reduce",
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
