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
  chooseRelease,
  type Handler,
  json,
  setupApp,
  titleApi,
} from "./testkit";

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-18T12:00:00Z") });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  window.location.hash = "";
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

const GB = 1024 ** 3;
const MOVIE = dune();
const table = () => screen.getByRole("table", { name: /^Releases for/ });
const rows = (el: Element | ReturnType<typeof within>) => [
  ...el.querySelectorAll(".rt-row"),
];
const nameOf = (row: Element) =>
  [...row.querySelector(".rt-file")!.childNodes]
    .filter((n) => n.nodeType === Node.TEXT_NODE)
    .map((n) => n.textContent)
    .join("");

function releasesApi(
  title: Title = MOVIE,
  releases?: Releases | Handler,
  extra?: Handler,
): Handler {
  return titleApi(
    title,
    async (url, init) => {
      const special = await extra?.(url, init);
      if (special) return special;
      if (url.pathname.endsWith("/releases") && init.method === "GET") {
        if (typeof releases === "function") return releases(url, init);
        if (releases) return json(releases);
      }
      return undefined;
    },
    aboutOf(),
  );
}

async function openMovie(
  title: Title = MOVIE,
  releases?: Releases | Handler,
  extra?: Handler,
) {
  setupApp(releasesApi(title, releases, extra), `#/title/${title.id}`);
  const main = await screen.findByRole("main");
  await screen.findByRole("heading", { name: title.title, level: 1 });
  await chooseRelease();
  await waitFor(() => expect(document.querySelector(".rl-t")).not.toBeNull());
  return main;
}

function again() {
  cleanup();
  window.location.hash = "";
}

test("one resolution offers no filter; Size sorts both ways with no order hint; names wrap at each dot", async () => {
  await openMovie(MOVIE, rels);
  const list = table();
  expect(rows(list)).toHaveLength(3);
  expect(screen.getByRole("button", { name: /Show 2 more/ })).toBeTruthy();
  expect(nameOf(rows(list)[0])).toBe("Dune.2021.2160p.WEB-DL");
  expect(rows(list)[0].querySelectorAll(".rt-file wbr").length).toBeGreaterThan(
    2,
  );

  fireEvent.click(screen.getByRole("button", { name: /^Size/ }));
  expect(rows(table())).toHaveLength(5);
  expect(nameOf(rows(table())[0])).toBe("Dune.2021.2160p.WEB-DL");
  expect(
    screen
      .getByRole("columnheader", { name: /^Size/ })
      .getAttribute("aria-sort"),
  ).toBe("descending");
  fireEvent.click(screen.getByRole("button", { name: /^Size/ }));
  expect(nameOf(rows(table())[0])).toBe("Dune.2021.720p.WEB");
  expect(screen.queryByText("Best first")).toBeNull();
  expect(table().querySelectorAll("[data-top=true]")).toHaveLength(0);

  again();
  await openMovie(MOVIE, {
    candidates: [
      rels.candidates[0],
      release("rel-x", "Dune.2021.2160p.REMUX", "Remux-2160p", 6e10, "Comet"),
    ],
    dropped: [],
  });
  expect(rows(table())).toHaveLength(2);
  expect(
    screen.queryByRole("group", { name: "Filter by resolution" }),
  ).toBeNull();
});

test("formats sit on the row as marks, on candidates and rejected releases alike, and a row without tags has none", async () => {
  await openMovie(MOVIE, {
    candidates: [
      {
        ...release(
          "rel-1",
          "Dune.2021.2160p.WEB-DL",
          "WEBDL-2160p",
          3e10,
          "Comet",
        ),
        tags: ["dd+-atmos", "hdr10+", "hevc"],
      },
      release("rel-2", "Dune.2021.1080p.WEB-DL", "WEBDL-1080p", 6e9, "Comet"),
    ],
    dropped: [
      {
        release: {
          ...release(
            "rel-3",
            "Dune.2021.2160p.Remux",
            "Remux-2160p",
            6e10,
            "Comet",
          ),
          tags: ["truehd", "dv-p7"],
        },
        reason: "profile_rejected",
        message: "rejected by profile: TrueHD audio, DV Profile 7",
      },
    ],
  });
  const formats = (row: Element) =>
    [
      ...row.querySelectorAll(".fmt:is([data-kind=format], [data-kind=codec])"),
    ].map((e) => e.textContent);
  const list = rows(table());
  expect(list).toHaveLength(2);
  expect(formats(list[0])).toEqual(["HDR10+", "Atmos", "HEVC"]);
  expect(formats(list[1])).toEqual([]);
  fireEvent.click(screen.getByRole("button", { name: "Rejected releases, 1" }));
  const rejected = screen.getByRole("table", { name: "Rejected releases" });
  expect(formats(rows(rejected)[0])).toEqual(["DV P7", "TrueHD"]);
});

test("a release rejected for its audio language says why and can be downloaded anyway", async () => {
  const grabs: string[] = [];
  await openMovie(
    MOVIE,
    {
      candidates: [
        release("rel-1", "Dune.2021.1080p.WEB-DL", "WEBDL-1080p", 6e9, "Comet"),
      ],
      dropped: [
        {
          release: release(
            "rel-5",
            "Dune.2021.LATINO.1080p.WEB-DL",
            "WEBDL-1080p",
            6e9,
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
            6e9,
            "Comet",
          ),
          reason: "audio_language_unknown",
          message: "audio language unknown: the release names none",
        },
      ],
    },
    (url, init) => {
      if (url.pathname.endsWith("/grab") && init.method === "POST") {
        grabs.push(url.pathname);
        return json(
          queued({
            titleId: "movie-1",
            releaseName: "Dune.2021.LATINO.1080p.WEB-DL",
          }),
          202,
        );
      }
      return undefined;
    },
  );
  fireEvent.click(screen.getByRole("button", { name: "Rejected releases, 2" }));
  const rejected = rows(
    screen.getByRole("table", { name: "Rejected releases" }),
  );
  expect(
    within(rejected[0] as HTMLElement).getByText(
      "audio language: Latin American Spanish, but this profile wants English",
    ),
  ).toBeTruthy();
  expect(
    within(rejected[1] as HTMLElement).getByRole("button", {
      name: "Download anyway Dune.2021.1080p.BluRay",
    }),
  ).toBeTruthy();
  fireEvent.click(
    within(rejected[0] as HTMLElement).getByRole("button", {
      name: "Download anyway Dune.2021.LATINO.1080p.WEB-DL",
    }),
  );
  await waitFor(() =>
    expect(document.querySelector(".toast")?.textContent).toBe(
      "Downloading soon: Dune.2021.LATINO.1080p.WEB-DL",
    ),
  );
  expect(grabs).toEqual(["/api/titles/movie-1/releases/rel-5/grab"]);
});

test("when every release was rejected it says so and keeps the rejected fold", async () => {
  const main = await openMovie(MOVIE, {
    candidates: [],
    dropped: [rels.dropped[2]],
  });
  expect(within(main).getByText(/None of the releases for/)).toBeTruthy();
  expect(screen.queryByRole("table", { name: /^Releases for/ })).toBeNull();
  expect(
    within(main).getByRole("button", { name: "Rejected releases, 1" }),
  ).toBeTruthy();
});

test("an uncached candidate is badged Uncached beside the Cached ones and can be picked", async () => {
  const grabs: string[] = [];
  const main = await openMovie(
    MOVIE,
    {
      candidates: [
        rels.candidates[0],
        release(
          "rel-6",
          "Dune.2021.720p.HDTV",
          "HDTV-720p",
          3e9,
          "Comet",
          false,
        ),
      ],
      dropped: [],
    },
    (url, init) => {
      if (url.pathname.endsWith("/grab") && init.method === "POST") {
        grabs.push(url.pathname);
        return json(
          queued({
            titleId: "movie-1",
            releaseName: "Dune.2021.720p.HDTV",
          }),
          202,
        );
      }
      return undefined;
    },
  );
  const list = rows(table());
  expect(
    within(list[0] as HTMLElement).getByText("Cached", { exact: true }),
  ).toBeTruthy();
  expect(within(list[1] as HTMLElement).getByText("Uncached")).toBeTruthy();
  expect(
    (list[1] as HTMLElement)
      .querySelector(".rt-c")
      ?.getAttribute("data-cached"),
  ).toBe("false");
  fireEvent.click(
    within(list[1] as HTMLElement).getByRole("button", {
      name: "Download Dune.2021.720p.HDTV",
    }),
  );
  await waitFor(() =>
    expect(grabs).toEqual(["/api/titles/movie-1/releases/rel-6/grab"]),
  );
  expect(
    within(main).queryByRole("button", { name: "This file is wrong" }),
  ).toBeNull();
});

test("closing an episode collapses it in place and a second click opens it again", async () => {
  setupApp(releasesApi(house(), rels), "#/title/series-2");
  const main = await screen.findByRole("main");
  await screen.findByRole("heading", { name: "House", level: 1 });
  const row = within(main)
    .getByRole("tabpanel")
    .querySelector<HTMLElement>("button.fr-main")!;
  fireEvent.click(row);
  await screen.findByRole("table", { name: /^Releases for/ });
  fireEvent.click(row);
  await waitFor(() => expect(row.getAttribute("aria-expanded")).toBe("false"));
  expect(screen.queryByRole("table", { name: /^Releases for/ })).toBeNull();
  fireEvent.click(row);
  await screen.findByRole("table", { name: /^Releases for/ });
});

const movieFile = (file: Record<string, unknown>, over: Partial<Title> = {}) =>
  dune({
    badge: { state: "downloaded", label: "Downloaded" },
    file: { name: "Dune.mkv", sizeBytes: GB, ...file } as Title["file"],
    ...over,
  });
const fileRow = (main: HTMLElement) =>
  within(main).getByRole("button", { name: /^Dune, .*\. Releases$/ });
const marks = (row: Element) =>
  [...row.querySelectorAll(".fmt")].map((e) => e.textContent);

test("a movie's file shows its marks and size on its row, and its names beside the releases once opened", async () => {
  let asked = 0;
  const title = dune({
    badge: { state: "downloaded", label: "Downloaded" },
    file: {
      name: "Dune (2021) [Bluray-1080p].mkv",
      sizeBytes: 9 * GB,
      release: "Dune.2021.1080p.BluRay.TrueHD.x264-GRP",
      quality: "BluRay",
      resolution: "1080p",
      tags: ["truehd", "avc"],
      importedAt: new Date(Date.now() - 3 * 3600 * 1000).toISOString(),
    },
  });
  setupApp(
    releasesApi(title, () => {
      asked++;
      return json(rels);
    }),
    "#/title/movie-1",
  );
  const main = await screen.findByRole("main");
  await screen.findByRole("heading", { name: "Dune", level: 1 });
  const row = fileRow(main);
  expect(marks(row)).toEqual(["1080p", "BluRay", "TrueHD"]);
  expect(row.textContent).toContain("9 GB · added 3 h ago");
  expect(row.textContent).not.toContain("marquee’s pick");
  expect(within(main).queryByText("Dune (2021) [Bluray-1080p].mkv")).toBeNull();
  expect(asked).toBe(0);

  fireEvent.click(row);
  await screen.findByRole("table", { name: /^Releases for/ });
  expect(
    within(main).getAllByRole("button", { name: /^Replace file / }).length,
  ).toBeGreaterThan(0);
  expect(within(main).getByText("Dune (2021) [Bluray-1080p].mkv")).toBeTruthy();
  expect(
    within(main).getByRole("button", { name: "This file is wrong" }),
  ).toBeTruthy();
  expect(asked).toBe(1);
});

test("the pick mark sits on the file when it is the first release, in the list when not, and on the file when the API says so", async () => {
  const show = async (file: Record<string, unknown>) => {
    again();
    setupApp(releasesApi(movieFile(file), rels), "#/title/movie-1");
    const main = await screen.findByRole("main");
    await screen.findByRole("heading", { name: "Dune", level: 1 });
    return main;
  };

  let main = await show({ release: "Dune.2021.2160p.WEB-DL" });
  fireEvent.click(fileRow(main));
  await screen.findByRole("table", { name: /^Releases for/ });
  await waitFor(() =>
    expect(rows(table())[0].getAttribute("data-top")).toBeNull(),
  );
  expect(fileRow(main).textContent).toContain("marquee’s pick");
  expect(within(main).getAllByText("marquee’s pick")).toHaveLength(1);

  main = await show({ release: "Dune.2021.1080p.BluRay.x264" });
  fireEvent.click(fileRow(main));
  await screen.findByRole("table", { name: /^Releases for/ });
  await waitFor(() =>
    expect(rows(table())[0].getAttribute("data-top")).toBe("true"),
  );
  expect(
    within(rows(table())[0] as HTMLElement).getByText("marquee’s pick"),
  ).toBeTruthy();
  expect(fileRow(main).textContent).not.toContain("marquee’s pick");

  main = await show({ release: "Dune.2021.2160p.WEB-DL", pick: true });
  expect(fileRow(main).textContent).toContain("marquee’s pick");
});

test("an adopted file says it is on disk with its size and no marks", async () => {
  setupApp(
    releasesApi(
      dune({
        badge: { state: "downloaded", label: "Downloaded" },
        file: { name: "Dune.mkv", sizeBytes: 4 * GB },
      }),
    ),
    "#/title/movie-1",
  );
  const main = await screen.findByRole("main");
  await screen.findByRole("heading", { name: "Dune", level: 1 });
  const row = fileRow(main);
  expect(row.textContent).toBe("On disk4 GB");
  expect(marks(row)).toEqual([]);
});

test("a short release list has no fold", async () => {
  await openMovie(MOVIE, {
    candidates: rels.candidates.slice(0, 2),
    dropped: [],
  });
  expect(rows(table())).toHaveLength(2);
  expect(screen.queryByRole("button", { name: /more releases/ })).toBeNull();
});

test("a double click on a release grabs it once", async () => {
  let grabs = 0;
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  try {
    await openMovie(MOVIE, rels, async (url, init) => {
      if (url.pathname.endsWith("/grab") && init.method === "POST") {
        grabs++;
        await held;
        return json(queued({ titleId: "movie-1" }), 202);
      }
      return undefined;
    });
    const pick = screen
      .getByRole("table", { name: /^Releases for/ })
      .querySelector<HTMLButtonElement>(
        "button.btn-small[aria-label^='Download ']",
      )!;
    fireEvent.click(pick);
    fireEvent.click(pick);
  } finally {
    release();
  }
  await screen.findByText("Queued", { exact: true });
  expect(grabs).toBe(1);
});
