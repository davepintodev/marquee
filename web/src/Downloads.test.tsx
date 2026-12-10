// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Download, TitleSummary } from "./api/types";
import {
  FakeEventSource,
  json,
  setupApp,
  findSaid,
  getSaid,
  querySaid,
} from "./testkit";

const GB = 1024 ** 3;

const episode = (n: number, over: Partial<Download> = {}): Download => ({
  id: `dl-${n}`,
  titleId: "series-1",
  titleName: "Friends",
  episode: `s01e${String(n).padStart(2, "0")}`,
  releaseName: `Friends.S01E${String(n).padStart(2, "0")}.1080p`,
  state: "queued",
  percent: 0,
  bytesDone: 0,
  bytesTotal: Math.round(3.6 * GB),
  stalled: false,
  bytesPerSecond: 0,
  ...over,
});

const running = (n: number, percent: number, over: Partial<Download> = {}) =>
  episode(n, {
    state: "downloading",
    percent,
    bytesDone: Math.round((3.6 * GB * percent) / 100),
    bytesPerSecond: 48 * 1024 ** 2,
    ...over,
  });

const season = (): Download[] => [
  running(1, 86),
  running(2, 82),
  ...Array.from({ length: 22 }, (_, i) => episode(i + 3)),
];

const dune: Download = {
  id: "dl-dune",
  titleId: "movie-1",
  titleName: "Dune",
  releaseName: "Dune.2021.2160p",
  state: "downloading",
  percent: 43,
  bytesDone: 4 * GB,
  bytesTotal: 9 * GB,
  stalled: false,
  bytesPerSecond: 0,
};

interface World {
  downloads: Download[];
  paused: boolean;
  titles: TitleSummary[];
  // Reads fail, so a queue can only come back from what the page itself restores.
  down?: boolean;
}

type Post = (
  url: URL,
  world: World,
) => Response | Promise<Response> | undefined;

function serve(world: World, post: Post = () => undefined) {
  return (url: URL, init: Request) => {
    if (init.method === "POST")
      return post(url, world) ?? json({ error: "nope" }, 404);
    if (world.down && url.pathname !== "/api/wall")
      return json({ error: "gone" }, 500);
    if (url.pathname === "/api/wall") return json({ items: [] });
    if (url.pathname === "/api/downloads")
      return json({ downloads: world.downloads, paused: world.paused });
    if (url.pathname === "/api/history") return json({ history: [] });
    if (url.pathname === "/api/titles") return json({ titles: world.titles });
    return json({ error: "nope" }, 404);
  };
}

const byId = (world: World, id: string) =>
  world.downloads.find((d) => d.id === id);
const swap = (world: World, id: string, over: Partial<Download>) => {
  world.downloads = world.downloads.map((d) =>
    d.id === id ? { ...d, ...over } : d,
  );
  return byId(world, id);
};

const friends = () =>
  screen
    .getByRole("heading", { level: 3, name: "Friends" })
    .closest("li") as HTMLElement;
const rows = () =>
  within(
    within(friends()).getByRole("list", { name: "Friends downloads" }),
  ).getAllByRole("listitem");
const open = async () => {
  fireEvent.click(
    await screen.findByRole("button", { name: "24 episodes of Friends" }),
  );
  return rows();
};
const rowOf = (code: string) =>
  rows().find((r) => within(r).queryByText(code)) as HTMLElement;

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.location.hash = "";
});

test("Pause on a row shows Paused before the server has answered", async () => {
  const world: World = { downloads: season(), paused: false, titles: [] };
  let answer: (r: Response) => void = () => {};
  const { writes } = setupApp(
    serve(world, (url) => {
      if (url.pathname === "/api/downloads/dl-1/pause")
        return new Promise<Response>((r) => (answer = r));
    }),
    "#/activity",
  );
  await open();

  fireEvent.click(
    within(rowOf("S01E01")).getByRole("button", {
      name: "Pause S01E01 of Friends",
    }),
  );

  expect(within(rowOf("S01E01")).getByText("Paused")).toBeTruthy();
  expect(
    within(rowOf("S01E01")).queryByRole("button", {
      name: "Pause S01E01 of Friends",
    }),
  ).toBeNull();
  expect(
    within(rowOf("S01E01")).getByRole("button", {
      name: "Resume S01E01 of Friends",
    }),
  ).toBeTruthy();
  await waitFor(() =>
    expect(writes).toEqual([
      { method: "POST", path: "/api/downloads/dl-1/pause", body: undefined },
    ]),
  );
  answer(json(swap(world, "dl-1", { state: "paused", bytesPerSecond: 0 })));
  await waitFor(() =>
    expect(within(rowOf("S01E01")).getByText("Paused")).toBeTruthy(),
  );
});

test("a page that opens while downloads are paused says so, and the live event flips it", async () => {
  const world: World = { downloads: [dune], paused: true, titles: [] };
  setupApp(serve(world), "#/activity");

  await screen.findByRole("button", { name: "Resume all downloads" });
  expect(getSaid("status").textContent).toContain("Downloads paused");
  await waitFor(() => expect(FakeEventSource.open().length).toBe(1));

  world.paused = false;
  FakeEventSource.open()[0].emit("downloads", { paused: false });

  await waitFor(() =>
    expect(screen.queryByText("Downloads paused")).toBeNull(),
  );
  expect(
    screen.getByRole("button", { name: "Pause all downloads" }),
  ).toBeTruthy();
});

test("a refused pause restores only its own row: a live update to another row stays", async () => {
  const world: World = { downloads: season(), paused: false, titles: [] };
  let refuse: () => void = () => {};
  setupApp(
    serve(world, (url) => {
      if (url.pathname === "/api/downloads/dl-1/pause")
        return new Promise<Response>(
          (r) =>
            (refuse = () => r(json({ error: "marquee did not answer" }, 502))),
        );
    }),
    "#/activity",
  );
  await open();
  await waitFor(() => expect(FakeEventSource.open().length).toBe(1));
  world.down = true;

  fireEvent.click(
    within(rowOf("S01E01")).getByRole("button", {
      name: "Pause S01E01 of Friends",
    }),
  );
  expect(within(rowOf("S01E01")).getByText("Paused")).toBeTruthy();
  FakeEventSource.open()[0].emit("progress", {
    downloadId: "dl-2",
    titleId: "series-1",
    episode: "s01e02",
    state: "downloading",
    percent: 95,
    bytesDone: Math.round(3.6 * GB * 0.95),
    bytesTotal: Math.round(3.6 * GB),
    bytesPerSecond: 48 * 1024 ** 2,
  });
  await within(rowOf("S01E02")).findByText("95%");
  refuse();

  await findSaid("alert");
  expect(within(rowOf("S01E01")).getByText("Downloading")).toBeTruthy();
  expect(within(rowOf("S01E02")).getByText("95%")).toBeTruthy();
});

test("Try again on a refused group pause asks for the group as it is now, not as it was", async () => {
  const world: World = {
    downloads: [running(1, 50), running(2, 40), episode(3)],
    paused: false,
    titles: [],
  };
  let asked = 0;
  let answer: (r: Response) => void = () => {};
  setupApp(
    serve(world, (url) => {
      if (url.pathname !== "/api/titles/series-1/downloads/pause")
        return undefined;
      asked += 1;
      return asked === 1
        ? json({ error: "marquee did not answer" }, 502)
        : new Promise<Response>((r) => (answer = r));
    }),
    "#/activity",
  );
  await screen.findByRole("list", { name: "Downloads" });
  await waitFor(() => expect(FakeEventSource.open().length).toBe(1));
  world.down = true;

  fireEvent.click(
    within(friends()).getByRole("button", {
      name: "Pause all downloads of Friends",
    }),
  );
  await findSaid("alert");
  FakeEventSource.open()[0].emit("progress", {
    downloadId: "dl-1",
    titleId: "series-1",
    episode: "s01e01",
    state: "verifying",
    percent: 100,
    bytesDone: Math.round(3.6 * GB),
    bytesTotal: Math.round(3.6 * GB),
    bytesPerSecond: 0,
  });
  await within(friends()).findByText(/S01E01 verifying/);

  fireEvent.click(screen.getByRole("button", { name: "Try again" }));

  await waitFor(() => expect(asked).toBe(2));
  expect(
    within(friends()).getByText("S01E01 verifying · 2 paused"),
  ).toBeTruthy();
  answer(json({ downloads: [] }));
});

test("progress events keep a row's speed and time left current", async () => {
  setupApp(
    serve({ downloads: season(), paused: false, titles: [] }),
    "#/activity",
  );
  await open();
  await waitFor(() => expect(FakeEventSource.open().length).toBe(1));

  FakeEventSource.open()[0].emit("progress", {
    downloadId: "dl-1",
    titleId: "series-1",
    episode: "s01e01",
    state: "downloading",
    percent: 90,
    bytesDone: Math.round(3.6 * GB * 0.9),
    bytesTotal: Math.round(3.6 * GB),
    bytesPerSecond: 10 * 1024 ** 2,
  });

  expect(
    await within(rowOf("S01E01")).findByText(
      "3.2 of 3.6 GB · 10 MB/s · 37 s left",
    ),
  ).toBeTruthy();
});

const progress = (d: Download, state: Download["state"], percent: number) => ({
  downloadId: d.id,
  titleId: d.titleId,
  episode: d.episode,
  state,
  percent,
  bytesDone: Math.round((3.6 * GB * percent) / 100),
  bytesTotal: Math.round(3.6 * GB),
  bytesPerSecond: 0,
});

test("a row's question closes when live progress makes the download unstoppable", async () => {
  const world: World = { downloads: season(), paused: false, titles: [] };
  setupApp(serve(world), "#/activity");
  await open();
  await waitFor(() => expect(FakeEventSource.open().length).toBe(1));
  fireEvent.click(
    within(rowOf("S01E01")).getByRole("button", {
      name: "Cancel S01E01 of Friends",
    }),
  );
  expect(within(rowOf("S01E01")).getByRole("group")).toBeTruthy();

  FakeEventSource.open()[0].emit(
    "progress",
    progress(world.downloads[0], "verifying", 100),
  );

  await waitFor(() =>
    expect(within(rowOf("S01E01")).getByText("Verifying")).toBeTruthy(),
  );
  expect(within(rowOf("S01E01")).queryByRole("group")).toBeNull();
});

test("a group's question closes when every download it would cancel is already finishing", async () => {
  const world: World = {
    downloads: [running(1, 90), running(2, 95)],
    paused: false,
    titles: [],
  };
  setupApp(serve(world), "#/activity");
  await screen.findByRole("list", { name: "Downloads" });
  await waitFor(() => expect(FakeEventSource.open().length).toBe(1));
  fireEvent.click(
    within(friends()).getByRole("button", {
      name: "Cancel all downloads of Friends",
    }),
  );
  expect(within(friends()).getByRole("group").textContent).toContain(
    "Cancel all 2 downloads",
  );

  FakeEventSource.open()[0].emit(
    "progress",
    progress(world.downloads[0], "verifying", 100),
  );
  await waitFor(() =>
    expect(within(friends()).getByRole("group").textContent).toContain(
      "Cancel the download of Friends",
    ),
  );
  FakeEventSource.open()[0].emit(
    "progress",
    progress(world.downloads[1], "importing", 100),
  );

  await waitFor(() =>
    expect(within(friends()).queryByRole("group")).toBeNull(),
  );
  expect(
    within(friends()).queryByRole("button", { name: /Cancel all/ }),
  ).toBeNull();
  expect(friends().textContent).not.toMatch(/Cancel all 0/);
});

test("Pause all on a group shows at once, before the server has answered", async () => {
  const world: World = {
    downloads: [...season(), dune],
    paused: false,
    titles: [],
  };
  let answer: (r: Response) => void = () => {};
  const { writes } = setupApp(
    serve(world, (url) => {
      if (url.pathname === "/api/titles/series-1/downloads/pause")
        return new Promise<Response>((r) => (answer = r));
    }),
    "#/activity",
  );
  await screen.findByRole("list", { name: "Downloads" });

  fireEvent.click(
    within(friends()).getByRole("button", {
      name: "Pause all downloads of Friends",
    }),
  );

  expect(within(friends()).getByText("24 paused")).toBeTruthy();
  expect(
    within(friends()).getByRole("button", {
      name: "Resume downloads of Friends",
    }),
  ).toBeTruthy();
  expect(
    within(
      screen
        .getByRole("heading", { name: "Dune" })
        .closest("li") as HTMLElement,
    ).getByText("Downloading"),
  ).toBeTruthy();
  await waitFor(() => expect(writes).toHaveLength(1));
  answer(json({ downloads: [] }));
});

test("Cancel all removes the group at once, before the server has answered", async () => {
  const world: World = {
    downloads: [...season(), dune],
    paused: false,
    titles: [],
  };
  let answer: (r: Response) => void = () => {};
  const { writes } = setupApp(
    serve(world, (url) => {
      if (url.pathname === "/api/titles/series-1/downloads/cancel")
        return new Promise<Response>((r) => (answer = r));
    }),
    "#/activity",
  );
  await screen.findByRole("list", { name: "Downloads" });

  fireEvent.click(
    within(friends()).getByRole("button", {
      name: "Cancel all downloads of Friends",
    }),
  );
  fireEvent.click(
    screen.getByRole("button", {
      name: /^Cancel all, .* of Friends$/,
    }),
  );

  expect(
    screen.queryByRole("heading", { level: 3, name: "Friends" }),
  ).toBeNull();
  expect(screen.getByRole("heading", { level: 3, name: "Dune" })).toBeTruthy();
  expect(querySaid("status")).toBeNull();
  await waitFor(() => expect(writes).toHaveLength(1));
  world.downloads = [dune];
  answer(new Response(null, { status: 204 }));
  expect((await findSaid("status")).textContent).toContain(
    "Cancelled 24 downloads of Friends",
  );
});

test("the global Pause all shows at once, before the server has answered", async () => {
  const world: World = {
    downloads: [...season(), dune],
    paused: false,
    titles: [],
  };
  let answer: (r: Response) => void = () => {};
  const { writes } = setupApp(
    serve(world, (url) => {
      if (url.pathname === "/api/downloads/pause")
        return new Promise<Response>((r) => (answer = r));
    }),
    "#/activity",
  );
  await open();

  fireEvent.click(screen.getByRole("button", { name: "Pause all downloads" }));

  expect(getSaid("status").textContent).toContain("Downloads paused");
  expect(
    screen.getByRole("button", { name: "Resume all downloads" }),
  ).toBeTruthy();
  expect(within(rowOf("S01E01")).getByText("Paused")).toBeTruthy();
  expect(
    within(
      screen
        .getByRole("heading", { name: "Dune" })
        .closest("li") as HTMLElement,
    ).getByText("Paused"),
  ).toBeTruthy();
  await waitFor(() => expect(writes).toHaveLength(1));
  answer(json({ downloads: world.downloads, paused: true }));
});

test("pausing a group of queued episodes reads as paused, not downloading", async () => {
  const world: World = {
    downloads: [...season(), dune],
    paused: false,
    titles: [],
  };
  setupApp(
    serve(world, (url) => {
      if (url.pathname === "/api/titles/series-1/downloads/pause")
        return json({ downloads: [] });
    }),
    "#/activity",
  );
  await screen.findByRole("list", { name: "Downloads" });

  fireEvent.click(
    within(friends()).getByRole("button", {
      name: "Pause all downloads of Friends",
    }),
  );

  expect(screen.getByText("1 downloading · 24 paused")).toBeTruthy();
});
