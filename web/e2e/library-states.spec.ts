import { queued, rels } from "../src/fixtures";
import { quietStream, reshape } from "./reshape";
import { chooseRelease, expect, go, test, type Page } from "./fixtures";

const scan = (over: Record<string, number> = {}) => ({
  titlesScanned: 22,
  adopted: 0,
  foundOnDisk: 0,
  missingOnDisk: 0,
  problems: 0,
  ...over,
});

async function rescanAnswers(page: Page, body: unknown) {
  let scans = 0;
  await page.route(/\/api\/library\/rescan$/, (r) => {
    scans++;
    return r.fulfill({ json: body });
  });
  return () => scans;
}

test("a library rescan that adopted titles reads the wall again", async ({
  page,
}) => {
  await rescanAnswers(page, scan({ adopted: 1 }));
  let walls = 0;
  page.on("request", (r) => {
    if (/\/api\/wall(\?|$)/.test(r.url())) walls++;
  });
  await go(page, "#/health");
  await expect.poll(() => walls).toBe(1);
  await page.getByRole("button", { name: "Rescan library" }).click();
  await expect(page.locator(".toast")).toHaveText(
    "Rescanned 22 titles: 1 adopted.",
  );
  await expect.poll(() => walls).toBe(2);
});

test("a rescan that changed nothing says so, and a double click scans once", async ({
  page,
}) => {
  const scans = await rescanAnswers(page, scan({ titlesScanned: 1 }));
  await go(page, "#/health");
  await page.getByRole("button", { name: "Rescan library" }).dblclick();
  await expect(page.locator(".toast")).toHaveText(
    "Rescanned 1 title. Nothing changed.",
  );
  expect(scans()).toBe(1);
});

const MOVIE = "movie-687163";
const NAME = "Project Hail Mary";

async function recheck(page: Page, answer: (t: object) => object) {
  await page.route(new RegExp(`/api/titles/${MOVIE}/rescan$`), async (r) => {
    const title = await (await page.request.get(`/api/titles/${MOVIE}`)).json();
    return r.fulfill({ json: answer(title) });
  });
  await go(page, `#/title/${MOVIE}`);
  const main = page.getByRole("main");
  await main.getByRole("button", { name: "More actions" }).click();
  await main.getByRole("button", { name: "Recheck file" }).click();
}

test("a movie recheck that finds its file gone says so", async ({ page }) => {
  await recheck(page, (t) => ({
    ...t,
    file: undefined,
    badge: { state: "missing", label: "Missing" },
  }));
  await expect(page.locator(".toast")).toHaveText(
    `Rescanned “${NAME}”: its file is gone from disk.`,
  );
});

test("a recheck that changes nothing says so", async ({ page }) => {
  await recheck(page, (t) => t);
  await expect(page.locator(".toast")).toHaveText(
    `Rescanned “${NAME}”. Nothing changed.`,
  );
});

test("a title outside the library has no Recheck", async ({ page }) => {
  await go(page, "#/title/movie-1233413");
  const main = page.getByRole("main");
  await expect(
    main.getByRole("button", { name: "Add", exact: true }),
  ).toBeVisible();
  await main.getByRole("button", { name: "More actions" }).click();
  await expect(main.getByRole("button", { name: /^Recheck/ })).toHaveCount(0);
});

async function wrongMovie(page: Page) {
  const calls: { path: string; body: unknown }[] = [];
  await page.route(/\/releases$/, (r) => r.fulfill({ json: rels }));
  await page.route(
    new RegExp(`/api/titles/${MOVIE}/wrong-file$`),
    async (r) => {
      calls.push({
        path: new URL(r.request().url()).pathname,
        body: r.request().postDataJSON(),
      });
      const title = await (
        await page.request.get(`/api/titles/${MOVIE}`)
      ).json();
      return r.fulfill({
        json: {
          ...title,
          file: undefined,
          badge: { state: "missing", label: "Missing" },
        },
      });
    },
  );
  await go(page, `#/title/${MOVIE}`);
  const main = page.getByRole("main");
  await main
    .getByRole("button", { name: /^Project Hail Mary, .*\. Releases$/ })
    .click();
  await expect(
    main.getByRole("table", { name: /^Releases for/ }),
  ).toBeVisible();
  await main.getByRole("button", { name: "This file is wrong" }).click();
  return { main, calls, ask: main.getByRole("group", { name: "Wrong file" }) };
}

test("Delete, search again on a wrong movie file deletes it and searches for another", async ({
  page,
}) => {
  const { main, calls, ask } = await wrongMovie(page);
  await ask.getByRole("button", { name: "Delete, search again" }).click();
  await expect(page.locator(".toast")).toHaveText(
    `Deleted the file for “${NAME}”. Searching again.`,
  );
  expect(calls).toEqual([
    { path: `/api/titles/${MOVIE}/wrong-file`, body: { reSearch: true } },
  ]);
  await expect(
    main.getByRole("button", { name: "This file is wrong" }),
  ).toHaveCount(0);
});

test("Delete, choose myself on a wrong movie file deletes it without a search and keeps the releases to choose from", async ({
  page,
}) => {
  const { main, calls, ask } = await wrongMovie(page);
  await ask.getByRole("button", { name: "Delete, choose myself" }).click();
  await expect(
    main.getByRole("button", { name: "Download Dune.2021.2160p.WEB-DL" }),
  ).toBeVisible();
  expect(calls).toEqual([
    { path: `/api/titles/${MOVIE}/wrong-file`, body: { reSearch: false } },
  ]);
});

test("a rejected release that can be overridden says Replace anyway when the movie has a file", async ({
  page,
}) => {
  await page.route(/\/releases$/, (r) => r.fulfill({ json: rels }));
  await go(page, `#/title/${MOVIE}`);
  const main = page.getByRole("main");
  await main
    .getByRole("button", { name: /^Project Hail Mary, .*\. Releases$/ })
    .click();
  await main.getByRole("button", { name: "Rejected releases, 3" }).click();
  await expect(
    main.getByRole("button", { name: "Replace anyway Dune.2021.1080p.WEB" }),
  ).toHaveText("Replace anyway");
  await expect(
    main.getByRole("button", { name: /^Download anyway/ }),
  ).toHaveCount(0);
});

test("a missing movie says Download and does not ask to replace", async ({
  page,
}) => {
  await page.route(/\/releases$/, (r) => r.fulfill({ json: rels }));
  const bodies: unknown[] = [];
  await page.route(/\/releases\/[^/]+\/grab$/, (r) => {
    bodies.push(r.request().postData());
    return r.fulfill({
      status: 202,
      json: queued({ titleId: "movie-1233413" }),
    });
  });
  const main = await chooseRelease(page);
  await main
    .getByRole("button", { name: "Download Dune.2021.2160p.WEB-DL" })
    .click();
  await expect.poll(() => bodies.length).toBe(1);
  expect(bodies[0]).toBeNull();
  await expect(main.getByRole("button", { name: /^Replace/ })).toHaveCount(0);
});

const SERIES = /\/api\/titles\/series-1408$/;

test("an episode on disk: Wrong file names it, warns about episodes sharing its file, and a grab replaces it", async ({
  page,
}) => {
  await reshape(page, SERIES, (t) => {
    const seasons = t.seasons as {
      number: number;
      episodes: { id: string; state: string; sharedEpisodes?: string[] }[];
    }[];
    for (const e of seasons.find((s) => s.number === 4)!.episodes)
      if (e.id === "s04e01" || e.id === "s04e02") {
        e.state = "downloaded";
        e.sharedEpisodes = ["s04e01", "s04e02"];
      }
    return t;
  });
  await page.route(/\/releases$/, (r) => r.fulfill({ json: rels }));
  const grabs: unknown[] = [];
  await page.route(/\/releases\/[^/]+\/grab$/, (r) => {
    grabs.push(r.request().postDataJSON());
    return r.fulfill({ status: 202, json: queued({ titleId: "series-1408" }) });
  });
  const wrong: unknown[] = [];
  await page.route(/\/episodes\/[^/]+\/wrong-file$/, (r) => {
    wrong.push(r.request().url());
    return r.fulfill({ status: 500, json: { error: "unexpected" } });
  });
  await go(page, "#/title/series-1408");
  const main = page.getByRole("main");
  const row = main.getByRole("button", { name: /^S04E01 Alone, on disk/ });
  await row.click();
  const replace = main.getByRole("button", { name: /^Replace file / });
  // The releases arriving push the button down; a click aimed before then lands on a row.
  await expect(replace.first()).toBeVisible();
  await main.getByRole("button", { name: "This file is wrong" }).click();
  const ask = main.getByRole("group", { name: "Wrong file" });
  await expect(ask).toContainText(/Delete S04E01 Alone and its subtitles/);
  await expect(ask).toContainText(/This file also holds S04E02 Big Baby/);
  await expect(ask).toContainText(/Deleting it removes them too/);
  expect(wrong).toEqual([]);
  await ask.getByRole("button", { name: "Cancel" }).click();

  await replace.first().click();
  await expect.poll(() => grabs.length).toBe(1);
  expect(grabs[0]).toMatchObject({
    replace: true,
    episode: expect.any(String),
  });
});

test("an episode that is not downloaded has no Wrong file", async ({
  page,
}) => {
  await page.route(/\/releases$/, (r) => r.fulfill({ json: rels }));
  await go(page, "#/title/series-1408");
  const main = page.getByRole("main");
  await main
    .getByRole("tabpanel")
    .getByRole("button", { name: /^S04E02 Big Baby, Nothing found/ })
    .click();
  await expect(
    main.getByRole("table", { name: /^Releases for/ }),
  ).toBeVisible();
  await expect(
    main.getByRole("button", { name: "This file is wrong" }),
  ).toHaveCount(0);
});

test("a title removed with its files kept leaves the grid and its counts, and comes back when a rescan adopts it again", async ({
  page,
}) => {
  await quietStream(page);
  const tile = page.getByRole("button", {
    name: /^A Charlie Brown Christmas \(1965\)/,
  });
  await page.route(/\/api\/titles\/movie-13187$/, (r) =>
    r.request().method() === "DELETE"
      ? r.fulfill({ status: 204 })
      : r.fallback(),
  );
  await rescanAnswers(page, scan({ adopted: 1 }));
  await go(page, "#/grid");
  const movies = page
    .getByRole("group", { name: "Filter the library" })
    .getByRole("button", { name: /^Movies, \d+$/ });
  const all = page.getByRole("combobox", { name: /^State: All, \d+$/ });
  const count = async (el: typeof movies) =>
    Number(/(\d+)$/.exec((await el.getAttribute("aria-label"))!)![1]);
  await expect(movies).toBeVisible();
  const before = { movies: await count(movies), all: await count(all) };
  await tile.first().click();
  const main = page.getByRole("main");
  await main.getByRole("button", { name: "More actions" }).click();
  await main.getByRole("button", { name: "Remove…" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Remove “A Charlie Brown Christmas”" })
    .click();
  await expect(page.locator(".toast")).toHaveText(
    /Its files are still on disk/,
  );
  await expect(page).toHaveURL(/#\/grid$/);
  await expect(tile).toHaveCount(0);
  await expect(movies).toHaveAccessibleName(`Movies, ${before.movies - 1}`);
  await expect(all).toHaveAccessibleName(`State: All, ${before.all - 1}`);

  await page.getByRole("link", { name: "Health" }).click();
  await page.getByRole("button", { name: "Rescan library" }).click();
  await expect(page.locator(".toast")).toHaveText(
    "Rescanned 22 titles: 1 adopted.",
  );
  await page.getByRole("button", { name: "Close" }).click();
  await expect(page).toHaveURL(/#\/grid$/);
  await expect(tile.first()).toBeVisible();
});

async function wrongEpisode(page: Page) {
  const sent: unknown[] = [];
  await page.route(/\/episodes\/s04e01\/wrong-file$/, async (r) => {
    sent.push(r.request().postDataJSON());
    const title = await (
      await page.request.get("/api/titles/series-1408")
    ).json();
    return r.fulfill({ json: title });
  });
  let lists = 0;
  await page.route(/\/releases(\?|$)/, (r) => {
    lists++;
    return r.fulfill({ json: rels });
  });
  await go(page, "#/title/series-1408");
  const main = page.getByRole("main");
  await main.getByRole("button", { name: /^S04E01 Alone, on disk/ }).click();
  await expect(
    main.getByRole("table", { name: /^Releases for/ }),
  ).toBeVisible();
  await main.getByRole("button", { name: "This file is wrong" }).click();
  const ask = main.getByRole("group", { name: "Wrong file" });
  await expect(ask).toContainText(/Delete S04E01 Alone and its subtitles/);
  return { main, ask, sent, lists: () => lists };
}

test("Delete, search again on an episode's wrong file deletes that file and says so", async ({
  page,
}) => {
  const { ask, sent } = await wrongEpisode(page);
  await ask.getByRole("button", { name: "Delete, search again" }).click();
  await expect(page.locator(".toast")).toHaveText(
    "Deleted the file for S04E01 Alone. Searching again.",
  );
  expect(sent).toEqual([{ reSearch: true }]);
});

test("Delete, choose myself on an episode's wrong file keeps its releases open for choosing", async ({
  page,
}) => {
  const { main, ask, sent, lists } = await wrongEpisode(page);
  await ask.getByRole("button", { name: "Delete, choose myself" }).click();
  await expect.poll(lists).toBe(2);
  expect(sent).toEqual([{ reSearch: false }]);
  await expect(
    main.getByRole("table", { name: /^Releases for/ }),
  ).toBeVisible();
});
