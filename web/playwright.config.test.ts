import { describe, expect, it } from "vitest";
import config from "./playwright.config";

// Without gracefulShutdown Playwright SIGKILLs each server, so smokeserve
// never removes its marquee-smoke-* folder from the temp dir.
describe("playwright config", () => {
  const servers = [config.webServer ?? []].flat();

  it("starts servers", () => {
    expect(servers.length).toBeGreaterThan(0);
  });

  it.each(servers.map((s) => [s.command, s]))(
    "stops %s with SIGTERM so it can clean up",
    (_, server) => {
      expect(server.gracefulShutdown?.signal).toBe("SIGTERM");
      expect(server.gracefulShutdown?.timeout).toBeGreaterThan(0);
    },
  );
});
