import { queued, release, rels } from "../src/fixtures";
import { outside, reshape } from "./reshape";
import { expect, go, test, type Locator, type Page } from "./fixtures";

const RELEASES = /\/api\/titles\/[^/]+\/releases$/;

async function serveReleases(page: Page, body: unknown) {
  await page.route(RELEASES, (r) => r.fulfill({ json: body }));
}

async function choose(page: Page, id = "movie-438631") {
  await outside(page, id);
  await go(page, `#/title/${id}`);
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { level: 1 })).toBeVisible();
  const more = main.getByRole("button", { name: "More actions" });
  await more.click();
  await main.getByRole("button", { name: "Choose release" }).click();
  return main;
}

const table = (main: Locator) =>
  main.getByRole("table", { name: /^Releases for/ });
const rows = (list: Locator) => list.locator(".rt-row");
const nameOf = (row: Locator) =>
  row.locator(".rt-file").evaluate((cell: Element) =>
    [...cell.childNodes]
      .filter((n) => n.nodeType === Node.TEXT_NODE)
      .map((n) => n.textContent)
      .join(""),
  );

test("one resolution offers no filter; Size sorts both ways with no order hint; names wrap at each dot", async ({
  page,
}) => {
  await serveReleases(page, rels);
  const main = await choose(page);
  const list = table(main);
  await expect(rows(list)).toHaveCount(3);
  await expect(main.getByRole("button", { name: "Show 2 more" })).toBeVisible();
  expect(await nameOf(rows(list).first())).toBe("Dune.2021.2160p.WEB-DL");
  expect(
    await rows(list).first().locator(".rt-file wbr").count(),
  ).toBeGreaterThan(2);

  await main.getByRole("button", { name: /^Size/ }).click();
  await expect(rows(list)).toHaveCount(5);
  expect(await nameOf(rows(list).first())).toBe("Dune.2021.2160p.WEB-DL");
  await expect(
    main.getByRole("columnheader", { name: /^Size/ }),
  ).toHaveAttribute("aria-sort", "descending");
  await main.getByRole("button", { name: /^Size/ }).click();
  expect(await nameOf(rows(list).first())).toBe("Dune.2021.720p.WEB");
  await expect(main.getByText("Best first")).toHaveCount(0);
  await expect(list.locator("[data-top=true]")).toHaveCount(0);

  await page.unroute(RELEASES);
  await serveReleases(page, {
    candidates: [
      rels.candidates[0],
      release("rel-x", "Dune.2021.2160p.REMUX", "Remux-2160p", 6e10, "Comet"),
    ],
    dropped: [],
  });
  const again = await choose(page);
  await expect(rows(table(again))).toHaveCount(2);
  await expect(
    again.getByRole("group", { name: "Filter by resolution" }),
  ).toHaveCount(0);
});

test("formats sit on the row as marks, on candidates and rejected releases alike, and a row without tags has none", async ({
  page,
}) => {
  await serveReleases(page, {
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
  const main = await choose(page);
  const formats = (row: Locator) =>
    row
      .locator(".fmt:is([data-kind=format], [data-kind=codec])")
      .allTextContents();
  const list = rows(table(main));
  await expect(list).toHaveCount(2);
  expect(await formats(list.nth(0))).toEqual(["HDR10+", "Atmos", "HEVC"]);
  expect(await formats(list.nth(1))).toEqual([]);
  await main.getByRole("button", { name: "Rejected releases, 1" }).click();
  const rejected = main.getByRole("table", { name: "Rejected releases" });
  expect(await formats(rows(rejected).first())).toEqual(["DV P7", "TrueHD"]);
});

test("a release rejected for its audio language says why and can be downloaded anyway", async ({
  page,
}) => {
  await serveReleases(page, {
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
  });
  const grabs: string[] = [];
  await page.route(/\/releases\/[^/]+\/grab$/, (r) => {
    grabs.push(new URL(r.request().url()).pathname);
    return r.fulfill({
      status: 202,
      json: queued({
        titleId: "movie-438631",
        releaseName: "Dune.2021.LATINO.1080p.WEB-DL",
      }),
    });
  });
  const main = await choose(page);
  await main.getByRole("button", { name: "Rejected releases, 2" }).click();
  const rejected = rows(main.getByRole("table", { name: "Rejected releases" }));
  await expect(
    rejected
      .nth(0)
      .getByText(
        "audio language: Latin American Spanish, but this profile wants English",
      ),
  ).toBeVisible();
  await expect(
    rejected.nth(1).getByRole("button", {
      name: "Download anyway Dune.2021.1080p.BluRay",
    }),
  ).toBeVisible();
  await rejected
    .nth(0)
    .getByRole("button", {
      name: "Download anyway Dune.2021.LATINO.1080p.WEB-DL",
    })
    .click();
  await expect(page.locator(".toast")).toHaveText(
    "Downloading soon: Dune.2021.LATINO.1080p.WEB-DL",
  );
  expect(grabs).toEqual(["/api/titles/movie-438631/releases/rel-5/grab"]);
});

test("when every release was rejected it says so and keeps the rejected fold", async ({
  page,
}) => {
  await serveReleases(page, { candidates: [], dropped: [rels.dropped[2]] });
  const main = await choose(page);
  await expect(main.getByText(/None of the releases for/)).toBeVisible();
  await expect(table(main)).toHaveCount(0);
  await expect(
    main.getByRole("button", { name: "Rejected releases, 1" }),
  ).toBeVisible();
});

test("an uncached candidate is badged Uncached beside the Cached ones and can be picked", async ({
  page,
}) => {
  await serveReleases(page, {
    candidates: [
      rels.candidates[0],
      release("rel-6", "Dune.2021.720p.HDTV", "HDTV-720p", 3e9, "Comet", false),
    ],
    dropped: [],
  });
  const grabs: string[] = [];
  await page.route(/\/releases\/[^/]+\/grab$/, (r) => {
    grabs.push(new URL(r.request().url()).pathname);
    return r.fulfill({
      status: 202,
      json: queued({
        titleId: "movie-438631",
        releaseName: "Dune.2021.720p.HDTV",
      }),
    });
  });
  const main = await choose(page);
  const list = rows(table(main));
  await expect(list.nth(0).getByText("Cached", { exact: true })).toBeVisible();
  await expect(list.nth(1).getByText("Uncached")).toBeVisible();
  await expect(list.nth(1).locator(".rt-c")).toHaveAttribute(
    "data-cached",
    "false",
  );
  await list
    .nth(1)
    .getByRole("button", { name: "Download Dune.2021.720p.HDTV" })
    .click();
  await expect
    .poll(() => grabs)
    .toEqual(["/api/titles/movie-438631/releases/rel-6/grab"]);
  await expect(
    main.getByRole("button", { name: "This file is wrong" }),
  ).toHaveCount(0);
});

test("closing an episode collapses it in place and a second click opens it again", async ({
  page,
}) => {
  await serveReleases(page, rels);
  await go(page, "#/title/series-1408");
  const main = page.getByRole("main");
  const row = main.getByRole("tabpanel").getByRole("button").first();
  await row.click();
  await expect(table(main)).toBeVisible();
  await row.click();
  await expect(row).toHaveAttribute("aria-expanded", "false");
  await expect(table(main)).toHaveCount(0);
  await row.click();
  await expect(table(main)).toBeVisible();
});

const MOVIE = /\/api\/titles\/movie-687163$/;
const fileRow = (main: Locator) =>
  main.getByRole("button", { name: /^Project Hail Mary, .*\. Releases$/ });
const marks = (row: Locator) => row.locator(".fmt").allTextContents();

test("a movie's file shows its marks and size on its row, and its names beside the releases once opened", async ({
  page,
}) => {
  await reshape(page, MOVIE, (t) => ({
    ...t,
    file: {
      name: "Dune (2021) [Bluray-1080p].mkv",
      sizeBytes: 9 * 1024 ** 3,
      release: "Dune.2021.1080p.BluRay.TrueHD.x264-GRP",
      quality: "BluRay",
      resolution: "1080p",
      tags: ["truehd", "avc"],
      importedAt: new Date(Date.now() - 3 * 3600 * 1000).toISOString(),
    },
  }));
  let asked = 0;
  await page.route(RELEASES, (r) => {
    asked++;
    return r.fulfill({ json: rels });
  });
  await go(page, "#/title/movie-687163");
  const main = page.getByRole("main");
  const row = fileRow(main);
  await expect(row).toBeVisible();
  expect(await marks(row)).toEqual(["1080p", "BluRay", "TrueHD"]);
  await expect(row).toContainText("9 GB · added 3 h ago");
  await expect(row).not.toContainText("marquee’s pick");
  await expect(main.getByText("Dune (2021) [Bluray-1080p].mkv")).toHaveCount(0);
  expect(asked).toBe(0);

  await row.click();
  await expect(
    table(main)
      .getByRole("button", { name: /^Replace file / })
      .first(),
  ).toBeVisible();
  await expect(main.getByText("Dune (2021) [Bluray-1080p].mkv")).toBeVisible();
  await expect(
    main.getByRole("button", { name: "This file is wrong" }),
  ).toBeVisible();
  expect(asked).toBe(1);
});

test("the pick mark sits on the file when it is the first release, in the list when not, and on the file when the API says so", async ({
  page,
}) => {
  const withFile = (file: Record<string, unknown>) =>
    reshape(page, MOVIE, (t) => ({
      ...t,
      file: { name: "Dune.mkv", sizeBytes: 1024 ** 3, ...file },
    }));
  await serveReleases(page, rels);

  await withFile({ release: "Dune.2021.2160p.WEB-DL" });
  await go(page, "#/title/movie-687163");
  let main = page.getByRole("main");
  await fileRow(main).click();
  await expect(fileRow(main)).toContainText("marquee’s pick");
  await expect(main.getByText("marquee’s pick")).toHaveCount(1);
  await expect(rows(table(main)).first()).not.toHaveAttribute("data-top");

  await page.unroute(MOVIE);
  await withFile({ release: "Dune.2021.1080p.WEB-DL" });
  await go(page, "#/title/movie-687163");
  main = page.getByRole("main");
  await fileRow(main).click();
  await expect(rows(table(main)).first()).toHaveAttribute("data-top", "true");
  await expect(
    rows(table(main)).first().getByText("marquee’s pick"),
  ).toBeVisible();
  await expect(fileRow(main)).not.toContainText("marquee’s pick");

  await page.unroute(MOVIE);
  await withFile({ release: "Dune.2021.2160p.WEB-DL", pick: true });
  await go(page, "#/title/movie-687163");
  await expect(fileRow(page.getByRole("main"))).toContainText("marquee’s pick");
});

test("an adopted file says it is on disk with its size and no marks", async ({
  page,
}) => {
  await reshape(page, MOVIE, (t) => ({
    ...t,
    file: { name: "Dune.mkv", sizeBytes: 4 * 1024 ** 3 },
  }));
  await go(page, "#/title/movie-687163");
  const row = fileRow(page.getByRole("main"));
  await expect(row).toHaveText("On disk4 GB");
  expect(await marks(row)).toEqual([]);
});
