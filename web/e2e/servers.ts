import { spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const token = "e2e-token";
// Four is CI's core count; a shared 12-core machine also runs other work.
export const defaultWorkers = 4;

export function workerCount(raw = process.env.MARQUEE_E2E_WORKERS): number {
  if (!raw) return defaultWorkers;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 ? n : defaultWorkers;
}

export type Server = "fake" | "locked" | "torbox" | "real";

export type ServerSpec = {
  command: string;
  args: string[];
  env: Record<string, string>;
  // The line that names the bound address: both binaries listen on port 0.
  addr: RegExp;
  startup: number;
};

const bin = (name: string) =>
  fileURLToPath(new URL(`../../bin/${name}`, import.meta.url));

const marqueeAddr = /addr=(127\.0\.0\.1:\d+)(?=\s)/;

export const specs: Record<Server, ServerSpec> = {
  fake: {
    command: bin("marquee"),
    args: ["--fake"],
    env: {
      MARQUEE_LISTEN: "127.0.0.1:0",
      MARQUEE_API_TOKEN: "",
      MARQUEE_FAKE_TORBOX: "",
    },
    addr: marqueeAddr,
    startup: 30_000,
  },
  locked: {
    command: bin("marquee"),
    args: ["--fake"],
    env: {
      MARQUEE_LISTEN: "127.0.0.1:0",
      MARQUEE_API_TOKEN: token,
      MARQUEE_FAKE_TORBOX: "",
    },
    addr: marqueeAddr,
    startup: 30_000,
  },
  // TorBox's settings and Health check only show with TorBox configured.
  torbox: {
    command: bin("marquee"),
    args: ["--fake"],
    env: {
      MARQUEE_LISTEN: "127.0.0.1:0",
      MARQUEE_API_TOKEN: "",
      MARQUEE_FAKE_TORBOX: "1",
    },
    addr: marqueeAddr,
    startup: 30_000,
  },
  // The real service with TMDB, AIOStreams, the debrid file server, TorBox,
  // Jellyfin and subfit faked.
  real: {
    command: bin("smokeserve"),
    args: ["--listen", "127.0.0.1:0"],
    env: {},
    addr: /listening on (127\.0\.0\.1:\d+)(?=\s)/,
    startup: 60_000,
  },
};

const defaultStopWithin = 10_000;

// One worker's servers, each started on first use on a free port, with the
// worker's own temp folder as TMPDIR so nothing is shared between workers.
export class Servers {
  private urls = new Map<Server, Promise<string>>();
  private children: [Server, ChildProcess][] = [];
  private dir: Promise<string>;
  private killOnExit = () => {
    for (const [, child] of this.children) {
      if (
        child.exitCode === null &&
        child.signalCode === null &&
        child.pid !== undefined
      ) {
        child.kill("SIGTERM");
      }
    }
  };

  constructor(
    worker: number,
    private readonly serverSpecs: Record<Server, ServerSpec> = specs,
    private readonly stopWithin = defaultStopWithin,
  ) {
    this.dir = mkdtemp(join(tmpdir(), `marquee-e2e-w${worker}-`));
    process.on("exit", this.killOnExit);
  }

  tempDir(): Promise<string> {
    return this.dir;
  }

  url(name: Server): Promise<string> {
    let url = this.urls.get(name);
    if (!url) {
      url = this.start(name);
      this.urls.set(name, url);
    }
    return url;
  }

  private async start(name: Server): Promise<string> {
    const spec = this.serverSpecs[name];
    const child = spawn(spec.command, spec.args, {
      env: { ...process.env, ...spec.env, TMPDIR: await this.dir },
      stdio: ["ignore", "pipe", "pipe"],
    });
    this.children.push([name, child]);
    let output = "";
    let timer: NodeJS.Timeout | undefined;
    let read: ((chunk: Buffer) => void) | undefined;
    try {
      const addr = await new Promise<string>((resolve, reject) => {
        read = (chunk: Buffer) => {
          output = (output + chunk.toString()).slice(-4096);
          const m = spec.addr.exec(output);
          if (m) resolve(m[1]);
        };
        child.stdout?.on("data", read);
        child.stderr?.on("data", read);
        child.once("error", reject);
        child.once("exit", (code, signal) =>
          reject(new Error(`exited (${signal ?? code}) before listening`)),
        );
        timer = setTimeout(
          () => reject(new Error(`not listening after ${spec.startup} ms`)),
          spec.startup,
        );
      });
      return `http://${addr}`;
    } catch (e) {
      throw new Error(`${name} server: ${(e as Error).message}\n${output}`, {
        cause: e,
      });
    } finally {
      clearTimeout(timer);
      if (read) {
        child.stdout?.off("data", read);
        child.stderr?.off("data", read);
      }
      // Keep draining the pipes so a chatty server cannot block on a full OS pipe buffer.
      child.stdout?.resume();
      child.stderr?.resume();
    }
  }

  async stop(): Promise<void> {
    process.off("exit", this.killOnExit);
    const problems: string[] = [];
    await Promise.all(
      this.children.map(async ([name, child]) => {
        if (!(await stopped(child, this.stopWithin))) {
          problems.push(`${name} ignored SIGTERM`);
        }
      }),
    );
    this.children = [];
    const dir = await this.dir;
    let left: string[];
    try {
      left = await readdir(dir);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
    if (left.length) {
      problems.push(`left in the temp folder: ${left.join(", ")}`);
    }
    if (problems.length) throw new Error(problems.join("; "));
  }
}

async function stopped(
  child: ChildProcess,
  stopWithin: number,
): Promise<boolean> {
  if (
    child.exitCode !== null ||
    child.signalCode !== null ||
    child.pid === undefined
  ) {
    return true;
  }
  const exit = new Promise<void>((resolve) =>
    child.once("exit", () => resolve()),
  );
  if (!child.kill("SIGTERM")) return true;
  let timer: NodeJS.Timeout | undefined;
  const gone = await Promise.race([
    exit.then(() => true),
    new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), stopWithin);
    }),
  ]);
  clearTimeout(timer);
  if (!gone && child.kill("SIGKILL")) {
    await exit;
  }
  return gone;
}
