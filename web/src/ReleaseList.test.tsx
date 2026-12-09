// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Releases, Title } from "./api/types";
import { aboutOf, dune, house, queued, release, rels } from "./fixtures";
import {
  json,
  setupApp,
  titleApi,
  findSaid,
  querySaid,
  chooseRelease,
} from "./testkit";

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.location.hash = "";
});

const serve =
  (
    releases: Releases | Response | (() => Promise<Response>),
    extra?: Parameters<typeof titleApi>[1],
  ) =>
  (url: URL, init: Request) => {
    if (url.pathname.endsWith("/releases"))
      return typeof releases === "function"
        ? releases()
        : releases instanceof Response
          ? releases
          : json(releases);
    return extra?.(url, init);
  };

async function openMovie(
  releases: Parameters<typeof serve>[0] = rels,
  extra?: Parameters<typeof titleApi>[1],
  movie: Title = dune(),
) {
  const world = setupApp(
    titleApi(movie, serve(releases, extra), aboutOf()),
    `#/title/${movie.id}`,
  );
  await screen.findByRole("heading", { name: movie.title, level: 1 });
  await chooseRelease();
  return world;
}

// The first row of a release table is its column headers.
const releaseRows = (list: HTMLElement) =>
  within(list).getAllByRole("row").slice(1);
const table = () => screen.findByRole("table", { name: "Releases for Dune" });
const namesOf = (list: HTMLElement) =>
  releaseRows(list).map((r) =>
    [...r.querySelector(".rt-file")!.childNodes]
      .filter((n) => n.nodeType === Node.TEXT_NODE)
      .map((n) => n.textContent)
      .join(""),
  );

test("a movie waits for a click before asking AIOStreams, and the click asks once and adds nothing", async () => {
  const { calls, writes } = setupApp(
    titleApi(dune(), serve(rels), aboutOf()),
    "#/title/movie-1",
  );
  await screen.findByRole("heading", { name: "Dune", level: 1 });
  expect(calls.some((u) => u.pathname.endsWith("/releases"))).toBe(false);

  await chooseRelease();
  await table();

  expect(
    calls.filter((u) => u.pathname.endsWith("/releases")).map((u) => u.search),
  ).toEqual([""]);
  expect(writes).toEqual([]);
});

test("the list is in marquee's order with a hint saying so, quality bold over its source, size, source and cache", async () => {
  await openMovie();
  const list = await table();

  expect(screen.getByText("Best first")).toBeTruthy();
  const rows = releaseRows(list);
  expect(namesOf(list)).toEqual([
    "Dune.2021.2160p.WEB-DL",
    "Dune.2021.1080p.BluRay.x264",
    "Dune.2021.1080p.WEB-DL",
  ]);
  const first = rows[0];
  expect(first.querySelector(".rt-q b")!.textContent).toBe("2160p");
  expect(first.querySelector(".fmt[data-kind=source]")!.textContent).toBe(
    "WEB-DL",
  );
  expect(within(first).getByText("32 GB")).toBeTruthy();
  expect(within(first).getByText("Comet")).toBeTruthy();
  expect(within(first).getByText("Cached")).toBeTruthy();
});

test("only marquee's pick is the solid one; every other Download is the plain word", async () => {
  await openMovie();
  const rows = releaseRows(await table());

  expect(rows.map((r) => r.getAttribute("data-top"))).toEqual([
    "true",
    null,
    null,
  ]);
  expect(
    within(rows[0]).getByRole("button", {
      name: "Download Dune.2021.2160p.WEB-DL",
    }).textContent,
  ).toBe("Download");
  expect(
    within(rows[1]).getByRole("button", {
      name: "Download Dune.2021.1080p.BluRay.x264",
    }).textContent,
  ).toBe("Download");
  expect(screen.queryByText("Download anyway")).toBeNull();
});

test("the resolutions are filters without counts, and a filter lists everything it matches", async () => {
  await openMovie();
  await table();
  const group = screen.getByRole("group", { name: "Filter by resolution" });

  expect(
    within(group)
      .getAllByRole("button")
      .map((b) => b.textContent),
  ).toEqual(["All", "2160p", "1080p", "720p"]);
  fireEvent.click(within(group).getByRole("button", { name: "720p" }));

  expect(
    within(group)
      .getByRole("button", { name: "720p" })
      .getAttribute("aria-pressed"),
  ).toBe("true");
  expect(
    namesOf(screen.getByRole("table", { name: "Releases for Dune" })),
  ).toEqual(["Dune.2021.720p.BluRay", "Dune.2021.720p.WEB"]);
  expect(screen.queryByText("Best first")).toBeNull();
  expect(screen.queryByRole("button", { name: /more releases/ })).toBeNull();
  fireEvent.click(within(group).getByRole("button", { name: "All" }));
  expect(
    releaseRows(screen.getByRole("table", { name: "Releases for Dune" })),
  ).toHaveLength(3);
});

test("a single resolution offers no filter", async () => {
  await openMovie({
    candidates: [
      rels.candidates[0],
      release(
        "rel-x",
        "Dune.2021.2160p.REMUX",
        "Remux-2160p",
        60_000_000_000,
        "Comet",
      ),
    ],
    dropped: [],
  });
  await table();
  expect(
    screen.queryByRole("group", { name: "Filter by resolution" }),
  ).toBeNull();
});

test("the rest of the list sits under a chevron 'Show more' fold, which opens and closes it", async () => {
  await openMovie();
  const more = await screen.findByRole("button", {
    name: "Show 2 more releases",
  });

  expect(more.textContent).toBe("Show 2 more");
  expect(more.getAttribute("aria-expanded")).toBe("false");
  expect(more.querySelector(".fold-chev")?.getAttribute("data-open")).toBe(
    "false",
  );
  fireEvent.click(more);
  expect(more.getAttribute("aria-expanded")).toBe("true");
  expect(more.querySelector(".fold-chev")?.getAttribute("data-open")).toBe(
    "true",
  );
  expect(
    namesOf(screen.getByRole("table", { name: "Releases for Dune" })),
  ).toHaveLength(5);
  fireEvent.click(more);
  expect(
    namesOf(screen.getByRole("table", { name: "Releases for Dune" })),
  ).toHaveLength(3);
});

test("a short list has no fold", async () => {
  await openMovie({ candidates: rels.candidates.slice(0, 4), dropped: [] });
  await table();
  expect(screen.queryByRole("button", { name: /more releases/ })).toBeNull();
});

test("Size sorts the list both ways and then shows everything, with no 'marquee's order' hint", async () => {
  await openMovie();
  await table();

  fireEvent.click(screen.getByRole("button", { name: /^Size/ }));
  expect(
    namesOf(screen.getByRole("table", { name: "Releases for Dune" }))[0],
  ).toBe("Dune.2021.2160p.WEB-DL");
  expect(
    releaseRows(screen.getByRole("table", { name: "Releases for Dune" })),
  ).toHaveLength(5);
  expect(
    screen
      .getByRole("columnheader", { name: /^Size/ })
      .getAttribute("aria-sort"),
  ).toBe("descending");
  fireEvent.click(screen.getByRole("button", { name: /^Size/ }));
  expect(
    namesOf(screen.getByRole("table", { name: "Releases for Dune" }))[0],
  ).toBe("Dune.2021.720p.WEB");
  expect(screen.queryByText("Best first")).toBeNull();
  expect(
    screen
      .queryAllByRole("row")
      .filter((r) => r.getAttribute("data-top") === "true"),
  ).toHaveLength(0);
});

test("dropped releases sit behind their own quieter fold, with the reason, and only a blocklisted one can be picked anyway", async () => {
  await openMovie();
  await table();
  const fold = screen.getByRole("button", { name: "Rejected releases, 3" });

  expect(fold.textContent).toBe("Rejected releases");
  expect(fold.querySelector(".fold-chev")?.getAttribute("data-open")).toBe(
    "false",
  );
  expect(
    screen.queryByText(
      "These do not fit the profile. You can still choose one.",
    ),
  ).toBeNull();
  fireEvent.click(fold);
  expect(fold.querySelector(".fold-chev")?.getAttribute("data-open")).toBe(
    "true",
  );

  expect(
    screen.getByText("These do not fit the profile. You can still choose one."),
  ).toBeTruthy();
  const rows = releaseRows(
    screen.getByRole("table", { name: "Rejected releases" }),
  );
  expect(rows).toHaveLength(3);
  expect(rows.every((r) => r.getAttribute("data-dropped") === "true")).toBe(
    true,
  );
  expect(
    within(rows[0]).getByText("not cached on the debrid service"),
  ).toBeTruthy();
  expect(within(rows[0]).queryByRole("button")).toBeNull();
  expect(within(rows[1]).getByText("a .exe file, not a video")).toBeTruthy();
  expect(within(rows[1]).queryByRole("button")).toBeNull();
  expect(
    within(rows[2]).getByText("failed before (stalled); blocked for 30 days"),
  ).toBeTruthy();
  expect(
    within(rows[2]).getByRole("button", {
      name: "Download anyway Dune.2021.1080p.WEB",
    }).textContent,
  ).toBe("Download anyway");
  fireEvent.click(fold);
  expect(screen.queryByRole("table", { name: "Rejected releases" })).toBeNull();
});

const tagged: Releases = {
  candidates: [
    {
      ...release(
        "rel-1",
        "Dune.2021.2160p.WEB-DL",
        "WEBDL-2160p",
        34_359_738_368,
        "Comet",
      ),
      tags: ["dd+-atmos", "hdr10+", "hevc"],
    },
    release(
      "rel-2",
      "Dune.2021.1080p.WEB-DL",
      "WEBDL-1080p",
      6_442_450_944,
      "Comet",
    ),
  ],
  dropped: [
    {
      release: {
        ...release(
          "rel-3",
          "Dune.2021.2160p.Remux",
          "Remux-2160p",
          60_000_000_000,
          "Comet",
        ),
        tags: ["truehd", "dv-p7"],
      },
      reason: "profile_rejected",
      message: "rejected by profile: TrueHD audio, DV Profile 7",
    },
    {
      release: release(
        "rel-4",
        "Dune.2021.1080p.exe",
        "WEBDL-1080p",
        4_194_304_000,
        "Torrentio",
      ),
      reason: "not_video",
      message: "a .exe file, not a video",
    },
  ],
};

test("formats sit on the row as marks, on candidates and dropped releases alike, and a row without tags has none", async () => {
  await openMovie(tagged);
  const rows = releaseRows(await table());
  const formats = (row: HTMLElement) =>
    [
      ...row.querySelectorAll(".fmt:is([data-kind=format], [data-kind=codec])"),
    ].map((t) => t.textContent);

  expect(formats(rows[0])).toEqual(["HDR10+", "Atmos", "HEVC"]);
  expect(formats(rows[1])).toEqual([]);

  fireEvent.click(screen.getByRole("button", { name: "Rejected releases, 2" }));
  const dropped = releaseRows(
    screen.getByRole("table", { name: "Rejected releases" }),
  );
  expect(formats(dropped[0])).toEqual(["DV P7", "TrueHD"]);
});

test("a release the profile rejected says why in words and can be picked anyway, which grabs it", async () => {
  const { writes } = await openMovie(tagged, (_url, init) =>
    init.method === "POST"
      ? json(queued({ releaseName: "Dune.2021.2160p.Remux" }), 202)
      : undefined,
  );
  await table();
  fireEvent.click(screen.getByRole("button", { name: "Rejected releases, 2" }));
  const rows = releaseRows(
    screen.getByRole("table", { name: "Rejected releases" }),
  );

  expect(
    within(rows[0]).getByText(
      "rejected by profile: TrueHD audio, DV Profile 7",
    ),
  ).toBeTruthy();
  expect(within(rows[1]).queryByRole("button")).toBeNull();
  fireEvent.click(
    within(rows[0]).getByRole("button", {
      name: "Download anyway Dune.2021.2160p.Remux",
    }),
  );

  expect((await findSaid("status")).textContent).toBe(
    "Downloading soon: Dune.2021.2160p.Remux",
  );
  expect(writes).toEqual([
    {
      method: "POST",
      path: "/api/titles/movie-1/releases/rel-3/grab",
      body: undefined,
    },
  ]);
  expect(within(rows[0]).getByText("Queued")).toBeTruthy();
});

const dubbed: Releases = {
  candidates: [
    release(
      "rel-1",
      "Dune.2021.1080p.WEB-DL",
      "WEBDL-1080p",
      6_442_450_944,
      "Comet",
    ),
  ],
  dropped: [
    {
      release: release(
        "rel-5",
        "Dune.2021.LATINO.1080p.WEB-DL",
        "WEBDL-1080p",
        6_442_450_944,
        "Comet",
      ),
      reason: "audio_language",
      message:
        "audio language: Latin American Spanish, but this profile wants English",
    },
    {
      release: release(
        "rel-6",
        "Dune.2021.1080p.BluRay",
        "Bluray-1080p",
        6_442_450_944,
        "Comet",
      ),
      reason: "audio_language_unknown",
      message: "audio language unknown: the release names none",
    },
  ],
};

test("a release dropped for its audio language says why and can be picked anyway", async () => {
  const { writes } = await openMovie(dubbed, (_url, init) =>
    init.method === "POST"
      ? json(queued({ releaseName: "Dune.2021.LATINO.1080p.WEB-DL" }), 202)
      : undefined,
  );
  await table();
  fireEvent.click(screen.getByRole("button", { name: "Rejected releases, 2" }));
  const rows = releaseRows(
    screen.getByRole("table", { name: "Rejected releases" }),
  );

  expect(
    within(rows[0]).getByText(
      "audio language: Latin American Spanish, but this profile wants English",
    ),
  ).toBeTruthy();
  expect(
    within(rows[1]).getByRole("button", {
      name: "Download anyway Dune.2021.1080p.BluRay",
    }),
  ).toBeTruthy();
  fireEvent.click(
    within(rows[0]).getByRole("button", {
      name: "Download anyway Dune.2021.LATINO.1080p.WEB-DL",
    }),
  );

  expect((await findSaid("status")).textContent).toBe(
    "Downloading soon: Dune.2021.LATINO.1080p.WEB-DL",
  );
  expect(writes).toEqual([
    {
      method: "POST",
      path: "/api/titles/movie-1/releases/rel-5/grab",
      body: undefined,
    },
  ]);
});

test("picking a release grabs it, confirms with a toast and refreshes the title", async () => {
  const { writes, calls } = await openMovie(rels, (url, init) =>
    init.method === "POST" &&
    url.pathname === "/api/titles/movie-1/releases/rel-1/grab"
      ? json(queued(), 202)
      : undefined,
  );
  await table();
  const before = calls.filter(
    (u) => u.pathname === "/api/titles/movie-1",
  ).length;

  fireEvent.click(
    screen.getByRole("button", { name: "Download Dune.2021.2160p.WEB-DL" }),
  );

  expect((await findSaid("status")).textContent).toBe(
    "Downloading soon: Dune.2021.2160p.WEB-DL",
  );
  expect(writes).toEqual([
    {
      method: "POST",
      path: "/api/titles/movie-1/releases/rel-1/grab",
      body: undefined,
    },
  ]);
  expect(screen.getByText("Queued", { selector: ".rl-queued" })).toBeTruthy();
  await waitFor(() =>
    expect(
      calls.filter((u) => u.pathname === "/api/titles/movie-1").length,
    ).toBe(before + 1),
  );
});

test("a blocklisted release picked by hand is grabbed", async () => {
  const { writes } = await openMovie(rels, (_url, init) =>
    init.method === "POST"
      ? json(queued({ releaseName: "Dune.2021.1080p.WEB" }), 202)
      : undefined,
  );
  await table();
  fireEvent.click(screen.getByRole("button", { name: "Rejected releases, 3" }));

  fireEvent.click(
    screen.getByRole("button", { name: "Download anyway Dune.2021.1080p.WEB" }),
  );

  await waitFor(() =>
    expect(writes.map((w) => w.path)).toEqual([
      "/api/titles/movie-1/releases/rel-8/grab",
    ]),
  );
  expect((await findSaid("status")).textContent).toMatch(/Dune/);
});

test("a double click on a release grabs it once", async () => {
  let release!: (r: Response) => void;
  const { writes } = await openMovie(rels, (_url, init) =>
    init.method === "POST"
      ? new Promise<Response>((res) => (release = res))
      : undefined,
  );
  const pick = await screen.findByRole("button", {
    name: "Download Dune.2021.2160p.WEB-DL",
  });

  fireEvent.click(pick);
  fireEvent.click(pick);
  await waitFor(() => expect(release).toBeDefined());
  release(json(queued(), 202));

  await findSaid("status");
  expect(writes).toHaveLength(1);
});

test("a refused grab shows the API's reason, keeps the list and can be tried again", async () => {
  let refuse = true;
  const { writes } = await openMovie(rels, (_url, init) =>
    init.method === "POST"
      ? refuse
        ? json(
            {
              error: "this release cannot be grabbed: a .exe file, not a video",
            },
            409,
          )
        : json(queued(), 202)
      : undefined,
  );
  fireEvent.click(
    await screen.findByRole("button", {
      name: "Download Dune.2021.2160p.WEB-DL",
    }),
  );

  expect((await findSaid("alert")).textContent).toContain("cannot be grabbed");
  expect(screen.getByRole("table", { name: "Releases for Dune" })).toBeTruthy();
  expect(querySaid("status")).toBeNull();
  refuse = false;
  fireEvent.click(
    screen.getByRole("button", { name: "Download Dune.2021.2160p.WEB-DL" }),
  );
  await findSaid("status");
  expect(writes).toHaveLength(2);
});

test("when the source is down it says so and Try again asks again", async () => {
  let up = false;
  await openMovie(() =>
    Promise.resolve(
      up ? json(rels) : json({ error: "AIOStreams did not answer" }, 502),
    ),
  );

  expect((await findSaid("alert")).textContent).toContain(
    "AIOStreams did not answer",
  );
  up = true;
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));

  expect(await table()).toBeTruthy();
});

test("no candidates says so and offers to search again", async () => {
  let again = false;
  await openMovie(() =>
    Promise.resolve(again ? json(rels) : json({ candidates: [], dropped: [] })),
  );

  const empty = await screen.findByText(/No releases for/);
  expect(empty.textContent).toBe("No releases for Dune yet.");
  expect(screen.queryByText(/None of the releases for/)).toBeNull();
  expect(screen.queryByRole("table", { name: "Releases for Dune" })).toBeNull();
  again = true;
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await table()).toBeTruthy();
});

test("when every release was dropped it says that, and the dropped fold is still there", async () => {
  await openMovie({ candidates: [], dropped: [rels.dropped[2]] });

  expect(await screen.findByText(/None of the releases for/)).toBeTruthy();
  expect(screen.queryByRole("table", { name: "Releases for Dune" })).toBeNull();
  expect(
    screen.getByRole("button", { name: "Rejected releases, 1" }),
  ).toBeTruthy();
});

test("a series lists the releases of the episode that was opened, asks for that episode, and grabs it", async () => {
  const { calls, writes } = setupApp(
    titleApi(
      house(),
      serve(rels, (_url, init) =>
        init.method === "POST"
          ? json(
              queued({
                titleId: "series-2",
                titleName: "House",
                episode: "s04e02",
              }),
              202,
            )
          : undefined,
      ),
      aboutOf(),
    ),
    "#/title/series-2",
  );
  await screen.findByRole("heading", { name: "House", level: 1 });
  const row = screen.getByRole("button", { name: /S04E02 Big Baby/ });

  fireEvent.click(row);

  expect(row.getAttribute("aria-expanded")).toBe("true");
  expect(await screen.findByText("Best first")).toBeTruthy();
  expect(
    calls.filter((u) => u.pathname.endsWith("/releases")).map((u) => u.search),
  ).toEqual(["?episode=s04e02"]);
  fireEvent.click(
    screen.getByRole("button", { name: "Download Dune.2021.2160p.WEB-DL" }),
  );
  await findSaid("status");
  expect(writes).toEqual([
    {
      method: "POST",
      path: "/api/titles/series-2/releases/rel-1/grab",
      body: { episode: "s04e02" },
    },
  ]);
});

test("leaving an episode closes its list, and a late answer for it never lands in the next episode's list", async () => {
  let lateE02!: (r: Response) => void;
  const other: Releases = {
    candidates: [
      release(
        "rel-9",
        "House.S04E03.1080p",
        "WEBDL-1080p",
        1_073_741_824,
        "Comet",
      ),
    ],
    dropped: [],
  };
  setupApp(
    titleApi(
      house(),
      (url) => {
        if (!url.pathname.endsWith("/releases")) return undefined;
        if (url.searchParams.get("episode") === "s04e02")
          return new Promise<Response>(
            (res) => (lateE02 = res),
          ) as unknown as Response;
        return json(other);
      },
      aboutOf(),
    ),
    "#/title/series-2",
  );
  await screen.findByRole("heading", { name: "House", level: 1 });
  fireEvent.click(screen.getByRole("button", { name: /S04E02 Big Baby/ }));
  await waitFor(() => expect(lateE02).toBeDefined());

  fireEvent.click(
    screen.getByRole("button", { name: /S04E03 You Don't Want to Know/ }),
  );
  // A running download waits to be asked before it costs a search.
  fireEvent.click(
    await screen.findByRole("button", { name: "Choose release" }),
  );
  await screen.findByText("House.S04E03.1080p");
  lateE02(json(rels));
  await new Promise((r) => setTimeout(r, 50));

  expect(screen.getByText("House.S04E03.1080p")).toBeTruthy();
  expect(screen.queryByText("Dune.2021.2160p.WEB-DL")).toBeNull();
  expect(
    screen
      .getByRole("button", { name: /S04E02 Big Baby/ })
      .getAttribute("aria-expanded"),
  ).toBe("false");
});

test("closing an episode collapses it in place and a second click opens it again", async () => {
  setupApp(titleApi(house(), serve(rels), aboutOf()), "#/title/series-2");
  await screen.findByRole("heading", { name: "House", level: 1 });
  const row = screen.getByRole("button", { name: /S04E02 Big Baby/ });

  fireEvent.click(row);
  await screen.findByRole("table", { name: /^Releases for/ });
  fireEvent.click(row);
  await waitFor(() => expect(row.getAttribute("aria-expanded")).toBe("false"));
  expect(screen.queryByRole("table", { name: /^Releases for/ })).toBeNull();
  fireEvent.click(row);
  expect(
    await screen.findByRole("table", { name: /^Releases for/ }),
  ).toBeTruthy();
});

test("an uncached candidate is badged Uncached next to the Cached ones, and can be picked", async () => {
  const uncached: Releases = {
    candidates: [
      rels.candidates[0],
      release(
        "rel-6",
        "Dune.2021.720p.HDTV",
        "HDTV-720p",
        3_221_225_472,
        "Comet",
        false,
      ),
    ],
    dropped: [],
  };
  const { writes } = await openMovie(uncached);
  const rows = releaseRows(await table());

  expect(within(rows[0]).getByText("Cached")).toBeTruthy();
  expect(within(rows[1]).getByText("Uncached")).toBeTruthy();
  expect(rows[1].querySelector(".rt-c")?.getAttribute("data-cached")).toBe(
    "false",
  );
  fireEvent.click(
    within(rows[1]).getByRole("button", {
      name: "Download Dune.2021.720p.HDTV",
    }),
  );
  await waitFor(() =>
    expect(writes.map((w) => w.path)).toEqual([
      "/api/titles/movie-1/releases/rel-6/grab",
    ]),
  );
});

const onDisk = (file: Title["file"]) =>
  dune({ badge: { state: "downloaded", label: "Downloaded" }, file });

const fileRow = () =>
  screen.findByRole("button", { name: /^Dune, .*\. Releases$/ });
const marksIn = (el: HTMLElement) =>
  [...el.querySelectorAll(".fmt")].map((m) => m.textContent);

test("a movie's file from a release shows its marks and size on the row, and its names beside the releases", async () => {
  const movie = onDisk({
    name: "Dune (2021) [Bluray-1080p].mkv",
    sizeBytes: 9 * 1024 ** 3,
    release: "Dune.2021.1080p.BluRay.TrueHD.x264-GRP",
    quality: "BluRay",
    resolution: "1080p",
    tags: ["truehd", "avc"],
    importedAt: new Date(Date.now() - 3 * 3600 * 1000).toISOString(),
  });
  const { calls } = setupApp(
    titleApi(movie, serve(rels), aboutOf()),
    `#/title/${movie.id}`,
  );
  const row = await fileRow();

  expect(marksIn(row)).toEqual(["1080p", "BluRay", "TrueHD"]);
  expect(row.textContent).toContain("9 GB · added 3 h ago");
  expect(row.textContent).not.toContain("marquee’s pick");
  expect(screen.queryByText("Dune (2021) [Bluray-1080p].mkv")).toBeNull();
  expect(calls.some((u) => u.pathname.endsWith("/releases"))).toBe(false);

  fireEvent.click(row);
  const list = await table();
  expect(
    within(list).getAllByRole("button", { name: /^Replace file / }).length,
  ).toBeGreaterThan(0);
  expect(screen.getByText("Dune (2021) [Bluray-1080p].mkv")).toBeTruthy();
  expect(
    screen.getByRole("button", { name: "This file is wrong" }),
  ).toBeTruthy();
  expect(calls.filter((u) => u.pathname.endsWith("/releases"))).toHaveLength(1);
});

test("a file that is the first release wears the pick mark, and the list then does not repeat it", async () => {
  const movie = onDisk({
    name: "Dune.mkv",
    release: "Dune.2021.2160p.WEB-DL",
    sizeBytes: 1024 ** 3,
  });
  setupApp(titleApi(movie, serve(rels), aboutOf()), `#/title/${movie.id}`);
  const row = await fileRow();
  fireEvent.click(row);
  const rows = releaseRows(await table());

  await waitFor(() => expect(row.textContent).toContain("marquee’s pick"));
  expect(screen.getAllByText("marquee’s pick")).toHaveLength(1);
  expect(rows[0].getAttribute("data-top")).toBeNull();
});

test("a file that is not the first release leaves the pick mark in the list", async () => {
  const movie = onDisk({
    name: "Dune.mkv",
    release: "Dune.2021.1080p.WEB-DL",
    sizeBytes: 1024 ** 3,
  });
  setupApp(titleApi(movie, serve(rels), aboutOf()), `#/title/${movie.id}`);
  const row = await fileRow();
  fireEvent.click(row);
  const rows = releaseRows(await table());

  expect(row.textContent).not.toContain("marquee’s pick");
  expect(within(rows[0]).getByText("marquee’s pick")).toBeTruthy();
  expect(rows[0].getAttribute("data-top")).toBe("true");
});

test("a file the API calls marquee's pick wears the mark before any release is asked for", async () => {
  const movie = onDisk({
    name: "Dune.mkv",
    release: "Dune.2021.2160p.WEB-DL",
    sizeBytes: 1024 ** 3,
    pick: true,
  });
  const { calls } = setupApp(
    titleApi(movie, serve(rels), aboutOf()),
    `#/title/${movie.id}`,
  );

  expect((await fileRow()).textContent).toContain("marquee’s pick");
  expect(calls.some((u) => u.pathname.endsWith("/releases"))).toBe(false);
});

test("a downloaded episode shows its file's marks, size and pick on the row", async () => {
  const series = house();
  series.seasons[0].episodes[0].file = {
    name: "House - S03E01 - Meaning [Bluray-1080p].mkv",
    sizeBytes: 3 * 1024 ** 3,
    release: "House.S03E01.1080p.BluRay.DTS-HD.x264-GRP",
    quality: "BluRay",
    resolution: "1080p",
    tags: ["dts-hd", "avc"],
    pick: true,
  };
  series.seasons = [series.seasons[0]];
  setupApp(titleApi(series, serve(rels), aboutOf()), `#/title/${series.id}`);
  const row = await screen.findByRole("button", {
    name: "S03E01 Meaning, 1080p, BluRay, DTS-HD, 3 GB, marquee’s pick. Releases",
  });

  expect(marksIn(row)).toEqual(["1080p", "BluRay", "DTS-HD"]);
  expect(row.textContent).toContain("3 GB");
  fireEvent.click(row);
  expect(
    await screen.findByText("House - S03E01 - Meaning [Bluray-1080p].mkv"),
  ).toBeTruthy();
});

test("an adopted file says it is on disk, with its size and no marks", async () => {
  const movie = onDisk({ name: "Dune.mkv", sizeBytes: 4 * 1024 ** 3 });
  setupApp(titleApi(movie, serve(rels), aboutOf()), `#/title/${movie.id}`);
  const row = await fileRow();

  expect(row.textContent).toBe("On disk4 GB");
  expect(marksIn(row)).toEqual([]);
});

test("subfit's status for the movie's file shows on its row", async () => {
  const movie = onDisk({ name: "Dune.mkv", sizeBytes: 1024 ** 3 });
  setupApp(
    titleApi(
      movie,
      (url, init) =>
        url.pathname === `/api/titles/${movie.id}/subtitles`
          ? json({ files: [{ state: "synced" }] })
          : serve(rels)(url, init),
      aboutOf(),
    ),
    `#/title/${movie.id}`,
  );
  expect(
    await screen.findByRole("button", { name: /^Subtitles synced$/i }),
  ).toBeTruthy();
});

test("a movie with no file has a row that opens its releases and nothing about a file", async () => {
  setupApp(titleApi(dune(), serve(rels), aboutOf()), "#/title/movie-1");
  await chooseRelease();
  await table();

  expect(
    screen.queryByRole("button", { name: "This file is wrong" }),
  ).toBeNull();
});

test("a release name has a place to wrap after each dot, so a narrow cell breaks between parts", async () => {
  await openMovie();
  const list = await table();

  const cell = releaseRows(list)[0].querySelector(".rt-file")!;

  expect(cell.querySelectorAll("wbr").length).toBeGreaterThan(2);
  expect(namesOf(list)[0]).toBe("Dune.2021.2160p.WEB-DL");
});
