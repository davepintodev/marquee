import { spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const token = "e2e-token";

export type Server = "fake" | "locked" | "torbox" | "real";

const bin = (name: string) =>
  fileURLToPath(new URL(`../../bin/${name}`, import.meta.url));

type Spec = {
  command: string;
  args: string[];
  env: Record<string, string>;
  // The line that names the bound address: both binaries listen on port 0.
  addr: RegExp;
  startup: number;
};

const specs: Record<Server, Spec> = {
  fake: {
    command: bin("marquee"),
    args: ["--fake"],
    env: { MARQUEE_LISTEN: "127.0.0.1:0" },
    addr: /addr=(127\.0\.0\.1:\d+)/,
    startup: 30_000,
  },
  locked: {
    command: bin("marquee"),
    args: ["--fake"],
    env: { MARQUEE_LISTEN: "127.0.0.1:0", MARQUEE_API_TOKEN: token },
    addr: /addr=(127\.0\.0\.1:\d+)/,
    startup: 30_000,
  },
  // TorBox's settings and Health check only show with TorBox configured.
  torbox: {
    command: bin("marquee"),
    args: ["--fake"],
    env: { MARQUEE_LISTEN: "127.0.0.1:0", MARQUEE_FAKE_TORBOX: "1" },
    addr: /addr=(127\.0\.0\.1:\d+)/,
    startup: 30_000,
  },
  // The real service with TMDB, AIOStreams, the debrid file server, TorBox,
  // Jellyfin and subfit faked.
  real: {
    command: bin("smokeserve"),
    args: ["--listen", "127.0.0.1:0"],
    env: {},
    addr: /listening on (127\.0\.0\.1:\d+)/,
    startup: 60_000,
  },
};

const stopWithin = 10_000;

// One worker's servers, each started on first use on a free port, with the
// worker's own temp folder as TMPDIR so nothing is shared between workers.
export class Servers {
  private urls = new Map<Server, Promise<string>>();
  private children: [Server, ChildProcess][] = [];
  private dir: Promise<string>;
  private killOnExit = () => {
    for (const [, child] of this.children) child.kill("SIGTERM");
  };

  constructor(worker: number) {
    this.dir = mkdtemp(join(tmpdir(), `marquee-e2e-w${worker}-`));
    process.on("exit", this.killOnExit);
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
    const spec = specs[name];
    const child = spawn(spec.command, spec.args, {
      env: { ...process.env, ...spec.env, TMPDIR: await this.dir },
      stdio: ["ignore", "pipe", "pipe"],
    });
    this.children.push([name, child]);
    let output = "";
    let timer: NodeJS.Timeout | undefined;
    try {
      const addr = await new Promise<string>((resolve, reject) => {
        const read = (chunk: Buffer) => {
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
    }
  }

  async stop(): Promise<void> {
    process.off("exit", this.killOnExit);
    const problems: string[] = [];
    await Promise.all(
      this.children.map(async ([name, child]) => {
        if (!(await stopped(child))) problems.push(`${name} ignored SIGTERM`);
      }),
    );
    const dir = await this.dir;
    const left = await readdir(dir);
    await rm(dir, { recursive: true, force: true });
    if (left.length)
      problems.push(`left in the temp folder: ${left.join(", ")}`);
    if (problems.length) throw new Error(problems.join("; "));
  }
}

async function stopped(child: ChildProcess): Promise<boolean> {
  if (child.exitCode !== null || child.signalCode !== null) return true;
  const exit = new Promise<void>((resolve) =>
    child.once("exit", () => resolve()),
  );
  child.kill("SIGTERM");
  let timer: NodeJS.Timeout | undefined;
  const gone = await Promise.race([
    exit.then(() => true),
    new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), stopWithin);
    }),
  ]);
  clearTimeout(timer);
  if (!gone) {
    child.kill("SIGKILL");
    await exit;
  }
  return gone;
}
