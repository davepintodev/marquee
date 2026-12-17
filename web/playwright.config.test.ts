import { access, readdir } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import config from "./playwright.config";
import {
  Servers,
  defaultWorkers,
  specs,
  type Server,
  type ServerSpec,
  workerCount,
} from "./e2e/servers";

const fakeServerScript = (mode: "clean" | "leak" | "ignore-sigterm") => `
const fs = require("node:fs");
const path = require("node:path");
const net = require("node:net");
const marker = path.join(process.env.TMPDIR, "marker.txt");
fs.writeFileSync(marker, String(process.pid));
const srv = net.createServer().listen(0, "127.0.0.1", () => {
  const { port } = srv.address();
  process.stdout.write("addr=127.0.0.1:" + port + "\\n");
});
process.on("SIGTERM", () => {
  if (${JSON.stringify(mode)} === "ignore-sigterm") return;
  if (${JSON.stringify(mode)} === "clean") fs.unlinkSync(marker);
  srv.close(() => process.exit(0));
});
`;

const marqueeAddr = specs.fake.addr;

function makeSpecs(
  mode: "clean" | "leak" | "ignore-sigterm",
): Record<Server, ServerSpec> {
  const spec: ServerSpec = {
    command: process.execPath,
    args: ["-e", fakeServerScript(mode)],
    env: {},
    addr: marqueeAddr,
    startup: 5_000,
  };
  return { fake: spec, locked: spec, torbox: spec, real: spec };
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

describe("playwright config", () => {
  it("runs parallel workers with no shared webServer processes", () => {
    expect(config.webServer).toBeUndefined();
    expect(config.workers).toBe(workerCount());
  });

  it("caps default workers at 4 and honors MARQUEE_E2E_WORKERS", () => {
    expect(defaultWorkers).toBe(4);
    expect(workerCount("")).toBe(4);
    expect(workerCount("2")).toBe(2);
    expect(workerCount("8")).toBe(8);
    expect(workerCount("0")).toBe(4);
    expect(workerCount("-1")).toBe(4);
    expect(workerCount("abc")).toBe(4);
    expect(workerCount("1.5")).toBe(4);
  });
});

describe("server startup output", () => {
  it("waits for a whole port before resolving the address", async () => {
    const script = `
      process.stdout.write("addr=127.0.0.1:123");
      setTimeout(() => process.stdout.write("45\\n"), 100);
    `;
    const spec: ServerSpec = {
      ...specs.fake,
      command: process.execPath,
      args: ["-e", script],
      env: {},
      startup: 5_000,
    };
    const w = new Servers(5, {
      fake: spec,
      locked: spec,
      torbox: spec,
      real: spec,
    });
    try {
      await expect(w.url("fake")).resolves.toBe("http://127.0.0.1:12345");
    } finally {
      await w.stop();
    }
  });

  it("matches only complete addresses for the built binaries", () => {
    expect(specs.fake.addr.exec("addr=127.0.0.1:123")).toBeNull();
    expect(specs.fake.addr.exec("time=x addr=127.0.0.1:12345 msg=x")?.[1]).toBe(
      "127.0.0.1:12345",
    );
    expect(specs.real.addr.exec("listening on 127.0.0.1:123")).toBeNull();
    expect(specs.real.addr.exec("listening on 127.0.0.1:12345\n")?.[1]).toBe(
      "127.0.0.1:12345",
    );
  });
});

describe("per-worker Servers", () => {
  it("gives each worker its own port and temp folder, reuses per worker, and cleans up on SIGTERM", async () => {
    const w0 = new Servers(0, makeSpecs("clean"));
    const w1 = new Servers(1, makeSpecs("clean"));
    const dir0 = await w0.tempDir();
    const dir1 = await w1.tempDir();
    try {
      const [u0a, u0b, u1] = await Promise.all([
        w0.url("fake"),
        w0.url("fake"),
        w1.url("fake"),
      ]);
      expect(u0a).toBe(u0b);
      expect(u0a).not.toBe(u1);
      expect(dir0).not.toBe(dir1);
      expect(await readdir(dir0)).toEqual(["marker.txt"]);
      expect(await readdir(dir1)).toEqual(["marker.txt"]);
    } finally {
      await Promise.all([w0.stop(), w1.stop()]);
    }
    expect(await exists(dir0)).toBe(false);
    expect(await exists(dir1)).toBe(false);
  });

  it("fails stop when a server leaves files behind and still removes the temp folder", async () => {
    const w = new Servers(2, makeSpecs("leak"));
    const dir = await w.tempDir();
    await w.url("fake");
    await expect(w.stop()).rejects.toThrow(/marker\.txt/);
    expect(await exists(dir)).toBe(false);
  });

  it("force-kills a server that ignores SIGTERM and fails stop", async () => {
    const w = new Servers(3, makeSpecs("ignore-sigterm"), 150);
    const dir = await w.tempDir();
    await w.url("fake");
    await expect(w.stop()).rejects.toThrow(/ignored SIGTERM/);
    expect(await exists(dir)).toBe(false);
  });

  it("does not hang in stop when spawning fails", async () => {
    const missing: ServerSpec = {
      command: "/nonexistent-marquee-binary-for-test",
      args: [],
      env: {},
      addr: marqueeAddr,
      startup: 1_000,
    };
    const w = new Servers(4, {
      fake: missing,
      locked: missing,
      torbox: missing,
      real: missing,
    });
    const dir = await w.tempDir();
    await expect(w.url("fake")).rejects.toThrow(/fake server:/);
    await expect(w.stop()).resolves.toBeUndefined();
    expect(await exists(dir)).toBe(false);
  });
});
