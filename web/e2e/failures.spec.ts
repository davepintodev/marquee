import { quietStream } from "./reshape";
import {
  expect,
  go,
  refuse,
  revealHistory,
  test,
  type Errors,
  type Page,
} from "./fixtures";

const WALL = /\/api\/wall(\?|$)/;
const toast = (page: Page) => page.locator(".toast");

// Once the page has its data, the reads that follow a refusal fail too, so
// only the page's own revert can bring a row back.
async function freezeActivity(page: Page, errors: Errors) {
  for (const url of [
    /\/api\/downloads$/,
    /\/api\/history(\?|$)/,
    /\/api\/titles$/,
  ])
    await refuse(page, errors, url, 503, "marquee is restarting.", "GET");
}

test("a wall that failed says why on the front, and Try again reloads it", async ({
  page,
  errors,
}) => {
  await refuse(page, errors, WALL, 502, "TMDB did not answer.");
  await go(page, "");
  await expect(
    page.getByRole("alert").filter({ hasText: "TMDB did not answer." }),
  ).toBeVisible();
  await page.unroute(WALL);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.locator(".ptile img").first()).toBeVisible();
});

test("a failed wall on the grid says why, search still works, and Try again brings the library", async ({
  page,
  errors,
}) => {
  await refuse(page, errors, WALL, 502, "TMDB did not answer.");
  await go(page, "#/grid");
  await expect(
    page.getByRole("alert").filter({ hasText: "TMDB did not answer." }),
  ).toBeVisible();
  await page.getByRole("searchbox").fill("dune");
  await expect(
    page.getByRole("list", { name: "Results" }).getByRole("button").first(),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await page.unroute(WALL);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.locator(".cell img").first()).toBeVisible();
});

test("the wall holds still placeholders while it loads, an empty one leaves the page plain, and the library keeps its search bar", async ({
  page,
}) => {
  let answer = () => {};
  const held = new Promise<void>((r) => (answer = r));
  await page.route(WALL, async (r) => {
    await held;
    await r.fulfill({ json: { items: [] } });
  });
  await go(page, "");
  const wall = page.getByRole("region", { name: "Posters" });
  await expect(wall).toHaveAttribute("aria-busy", "true");
  await expect(wall.locator(".pplaceholder").first()).toBeVisible();
  answer();
  await expect(wall).toHaveAttribute("aria-busy", "false");
  await expect(wall.locator(".ptile")).toHaveCount(0);
  await go(page, "#/grid");
  await expect(page.getByRole("searchbox")).toBeVisible();
});

test("a search error shows the API's message in the panel and clears with the query", async ({
  page,
  errors,
}) => {
  await refuse(
    page,
    errors,
    /\/api\/search/,
    503,
    "TMDB is busy, try again shortly.",
  );
  await go(page, "#/grid");
  await page.getByRole("searchbox").fill("dune");
  const panel = page.locator(".search-panel");
  await expect(panel).toContainText("TMDB is busy, try again shortly.");
  await page.getByRole("searchbox").fill("");
  await expect(page.getByText("TMDB is busy, try again shortly.")).toHaveCount(
    0,
  );
});

test("a search whose answer is not JSON gives a plain message, never a crash", async ({
  page,
  errors,
}) => {
  errors.allow(500, /\/api\/search/);
  await page.route(/\/api\/search/, (r) =>
    r.fulfill({ status: 500, body: "<html>proxy error</html>" }),
  );
  await go(page, "#/grid");
  await page.getByRole("searchbox").fill("dune");
  await expect(page.locator(".search-panel")).toContainText(/\w/);
  await expect(page.locator(".search-panel")).not.toContainText("<html>");
});

test("a failed add says why on the page, and Add tried again adds it", async ({
  page,
  errors,
}) => {
  const add = /\/api\/titles$/;
  await refuse(page, errors, add, 502, "TMDB refused the key.", "POST");
  await go(page, "#/title/movie-496243");
  const main = page.getByRole("main");
  await main.getByRole("button", { name: "Add", exact: true }).click();
  await expect(main).toContainText("TMDB refused the key.");
  await page.unroute(add);
  await main.getByRole("button", { name: "Add", exact: true }).click();
  await expect(toast(page)).toContainText("Parasite");
  await expect(
    main.getByRole("button", { name: "Monitored", exact: true }),
  ).toBeVisible();
});

test("a failed series add from the monitor menu closes the menu, says why, and Try again keeps the choice", async ({
  page,
  errors,
}) => {
  const add = /\/api\/titles$/;
  const sent: string[] = [];
  page.on("request", (r) => {
    if (add.test(r.url()) && r.method() === "POST") sent.push(r.postData()!);
  });
  await refuse(page, errors, add, 502, "TMDB refused the key.", "POST");
  await go(page, "#/title/series-60622");
  const main = page.getByRole("main");
  await main.getByRole("button", { name: "Choose what to monitor" }).click();
  await page.getByRole("menuitem").nth(2).click();
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(main).toContainText("TMDB refused the key.");
  await page.unroute(add);
  await main.getByRole("button", { name: "Try again" }).click();
  await expect(toast(page)).toContainText("Fargo");
  expect(sent).toHaveLength(2);
  expect(JSON.parse(sent[1]).monitor).toBe(JSON.parse(sent[0]).monitor);
});

test("without profiles from the API a title can still be added and shows no picker", async ({
  page,
  errors,
}) => {
  await refuse(page, errors, /\/api\/profiles$/, 500, "Profiles unreadable.");
  await go(page, "#/title/series-136315");
  const main = page.getByRole("main");
  await main.getByRole("button", { name: "More actions" }).click();
  await expect(
    main.getByRole("combobox", { name: "Quality profile" }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");
  await main.getByRole("button", { name: "Add", exact: true }).click();
  await expect(toast(page)).toContainText("The Bear");
});

test("Activity that failed to load says why with one way to try again", async ({
  page,
  errors,
}) => {
  await refuse(
    page,
    errors,
    /\/api\/downloads$/,
    500,
    "The queue is unreadable.",
    "GET",
  );
  // A live event would refetch the queue on its own once it is readable
  // and race the click; with the stream held, Try again is the only way back.
  await page.route(/\/api\/events$/, () => {});
  await go(page, "#/activity");
  await expect(
    page.getByRole("alert").filter({ hasText: "The queue is unreadable." }),
  ).toBeVisible();
  await page.unroute(/\/api\/downloads$/);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(
    page.getByRole("heading", { name: "Downloading" }),
  ).toBeVisible();
});

test("a refused retry says why and keeps the button; a failed one offers Try again in its toast", async ({
  page,
  errors,
}) => {
  const retry = /\/api\/history\/[^/]+\/retry$/;
  await refuse(page, errors, retry, 409, "That release is already queued.");
  await go(page, "#/activity");
  const button = page
    .getByRole("region", { name: "History" })
    .getByRole("button", { name: /^Retry / })
    .first();
  await revealHistory(page, button);
  const name =
    (await button.getAttribute("aria-label")) ?? (await button.textContent());
  await button.click();
  await expect(toast(page)).toContainText("That release is already queued.");
  await expect(
    page
      .getByRole("region", { name: "History" })
      .getByRole("button", { name: name! })
      .first(),
  ).toBeVisible();
});

test("a pause the server refuses puts the row back and its toast tries again", async ({
  page,
  errors,
}) => {
  const pause = /\/api\/downloads\/[^/]+\/pause$/;
  await refuse(page, errors, pause, 409, "That download is finishing.");
  await quietStream(page);
  await go(page, "#/activity");
  await page.getByRole("button", { name: /^\d+ episodes of Friends$/ }).click();
  await freezeActivity(page, errors);
  const list = page.getByRole("list", { name: "Friends downloads" });
  const pauseName = (await list
    .getByRole("button", { name: /^Pause / })
    .first()
    .getAttribute("aria-label"))!;
  const resumeName = pauseName.replace(/^Pause/, "Resume");
  await list.getByRole("button", { name: pauseName, exact: true }).click();
  await expect(toast(page)).toContainText("That download is finishing.");
  await expect(
    list.getByRole("button", { name: pauseName, exact: true }),
  ).toBeVisible();
  await expect(
    list.getByRole("button", { name: resumeName, exact: true }),
  ).toHaveCount(0);
  await page.unroute(pause);
  await toast(page).getByRole("button", { name: "Try again" }).click();
  const resume = list.getByRole("button", { name: resumeName, exact: true });
  await expect(resume).toBeVisible();
  await resume.click();
  await expect(
    list.getByRole("button", { name: pauseName, exact: true }),
  ).toBeVisible();
});

test("a refused Cancel all brings the group back, and a refused global Pause all unsays itself", async ({
  page,
  errors,
}) => {
  await refuse(
    page,
    errors,
    /\/api\/titles\/[^/]+\/downloads\/cancel$/,
    409,
    "Nothing to cancel.",
  );
  await refuse(
    page,
    errors,
    /\/api\/downloads\/pause$/,
    500,
    "Could not pause.",
  );
  await quietStream(page);
  await go(page, "#/activity");
  await expect(
    page.getByRole("heading", { level: 3, name: "Friends" }),
  ).toBeVisible();
  await freezeActivity(page, errors);
  await page
    .getByRole("button", { name: "Cancel all downloads of Friends" })
    .click();
  await page
    .getByRole("button", { name: /^Cancel all, .* of Friends$/ })
    .click();
  await expect(toast(page)).toContainText("Nothing to cancel.");
  await expect(
    page.getByRole("heading", { level: 3, name: "Friends" }),
  ).toBeVisible();

  await page
    .getByRole("button", { name: "Pause all downloads", exact: true })
    .click();
  await expect(toast(page)).toContainText("Could not pause.");
  await expect(
    page.getByRole("button", { name: "Pause all downloads", exact: true }),
  ).toBeVisible();
});

test("Discover's failed first page shows the error with a way to retry", async ({
  page,
  errors,
}) => {
  await refuse(page, errors, /\/api\/discover/, 502, "TMDB did not answer.");
  await go(page, "#/explore/discover");
  await expect(
    page.getByRole("alert").filter({ hasText: "TMDB did not answer." }),
  ).toBeVisible();
  await page.unroute(/\/api\/discover/);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(
    page
      .getByRole("list", { name: "Discover results" })
      .getByRole("button")
      .first(),
  ).toBeVisible();
});

test("Explore's failure shows the usual error with Try again, and a service with nothing says so", async ({
  page,
  errors,
}) => {
  await refuse(page, errors, /\/api\/explore/, 502, "TMDB did not answer.");
  await go(page, "#/explore");
  await expect(
    page.getByRole("alert").filter({ hasText: "TMDB did not answer." }),
  ).toBeVisible();
  await page.unroute(/\/api\/explore/);
  await page.route(/\/api\/explore/, (r) =>
    r.fulfill({ json: { shelves: [] } }),
  );
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(
    page.getByRole("heading", { name: "Explore", level: 1 }),
  ).toBeVisible();
  await expect(page.locator(".shelf")).toHaveCount(0);
  await expect(page.getByRole("main")).toContainText(
    "Explore is empty right now.",
  );
});

test("Health that cannot be read says why, Try again reads again, and a failing Check again replaces the stale answer", async ({
  page,
  errors,
}) => {
  const health = /\/api\/health/;
  await refuse(page, errors, health, 500, "Health is unreadable.");
  await go(page, "#/health");
  await expect(
    page.getByRole("alert").filter({ hasText: "Health is unreadable." }),
  ).toBeVisible();
  await page.unroute(health);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText(/passing/)).toBeVisible();

  await refuse(page, errors, health, 500, "Health is unreadable.");
  await page.getByRole("button", { name: "Check again" }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "Health is unreadable." }),
  ).toBeVisible();
  await expect(page.getByText(/passing/)).toHaveCount(0);
});

test("the Health icon has a dot only when a check fails, not while its read fails", async ({
  page,
  errors,
}) => {
  const link = page
    .getByRole("navigation", { name: "Pages" })
    .getByRole("link", { name: /^Health/ });
  await page.route(/\/api\/health/, (r) =>
    r.fulfill({
      json: {
        status: "warn",
        dryRun: false,
        checks: [
          {
            id: "jellyfin",
            name: "Jellyfin",
            status: "warn",
            message: "Slow.",
          },
        ],
        libraryTotals: {
          movies: { monitored: 0, onDisk: 0, total: 0 },
          episodes: { monitored: 0, onDisk: 0, total: 0 },
        },
        libraryProblems: [],
      },
    }),
  );
  await go(page, "#/grid");
  await expect(page.locator(".cell img").first()).toBeVisible();
  await expect(link.locator("i")).toHaveCount(0);

  await page.unroute(/\/api\/health/);
  await refuse(page, errors, /\/api\/health/, 500, "Unreadable.");
  await go(page, "#/grid");
  await expect(page.locator(".cell img").first()).toBeVisible();
  await expect(link.locator("i")).toHaveCount(0);
});

test("a failed library rescan says why in an error toast and the button comes back", async ({
  page,
  errors,
}) => {
  await refuse(
    page,
    errors,
    /\/api\/library\/rescan$/,
    500,
    "The library folder is gone.",
  );
  await go(page, "#/health");
  await page.getByRole("button", { name: "Rescan library" }).click();
  await expect(toast(page)).toContainText("The library folder is gone.");
  await expect(
    page.getByRole("button", { name: "Rescan library" }),
  ).toBeEnabled();
});

test("a failed title rescan is said in words", async ({ page, errors }) => {
  await refuse(
    page,
    errors,
    /\/api\/titles\/[^/]+\/rescan$/,
    500,
    "The folder is unreadable.",
  );
  await go(page, "#/title/series-213375");
  await page.getByRole("button", { name: "Recheck files" }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "The folder is unreadable." }),
  ).toBeVisible();
});

test("a refused file deletion in dry run keeps the title and says why", async ({
  page,
  errors,
}) => {
  await refuse(
    page,
    errors,
    /\/api\/titles\/movie-687163/,
    409,
    "Dry run is on, so no file is deleted.",
    "DELETE",
  );
  await go(page, "#/title/movie-687163");
  const main = page.getByRole("main");
  await main.getByRole("button", { name: "More actions" }).click();
  await main.getByRole("button", { name: "Remove…" }).click();
  const dialog = page.getByRole("alertdialog");
  await dialog.getByLabel("Also delete files from disk").check();
  await dialog
    .getByRole("button", { name: /^Remove “Project Hail Mary” and delete/ })
    .click();
  await expect(
    page.getByText("Dry run is on, so no file is deleted."),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Project Hail Mary", level: 1 }),
  ).toBeVisible();
});

test("a refused Wrong file says why and keeps the question open", async ({
  page,
  errors,
}) => {
  await refuse(
    page,
    errors,
    /\/wrong-file(\?|$)/,
    409,
    "Dry run is on, so no file is deleted.",
  );
  await go(page, "#/title/movie-687163");
  const main = page.getByRole("main");
  await main.getByRole("button", { name: "Replace file" }).click();
  // The releases arriving push the button down; a click aimed before then lands on a row.
  await expect(
    main.getByRole("table", { name: /^Releases for/ }),
  ).toBeVisible();
  await main.getByRole("button", { name: "This file is wrong" }).click();
  const ask = main.getByRole("group", { name: "Wrong file" });
  await ask.getByRole("button", { name: "Delete, search again" }).click();
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "Dry run is on, so no file is deleted." }),
  ).toBeVisible();
  await expect(ask.getByRole("button", { name: "Cancel" })).toBeVisible();
});

test("a failed downloads read still shows the grid filtered by state", async ({
  page,
  errors,
}) => {
  await refuse(page, errors, /\/api\/downloads$/, 500, "Unreadable.", "GET");
  await go(page, "#/grid");
  await page.getByRole("combobox", { name: /^State:/ }).click();
  await page.getByRole("option", { name: /^Downloaded/ }).click();
  await expect(
    page
      .getByRole("list", { name: "Library titles" })
      .getByRole("button")
      .first(),
  ).toBeVisible();
  await page.getByRole("combobox", { name: /^State:/ }).click();
  await page.getByRole("option", { name: /^All/ }).click();
});

test("a refused Not interested says so on the page and leaves the title on its shelves", async ({
  page,
  errors,
}) => {
  await refuse(page, errors, /\/not-interested$/, 500, "Could not save that.");
  await go(page, "#/title/series-95480");
  const main = page.getByRole("main");
  await main.getByRole("button", { name: "More actions" }).click();
  await main.getByRole("button", { name: "Not interested" }).click();
  await expect(page.getByText("Could not save that.")).toBeVisible();
  await go(page, "#/explore");
  await expect(
    page
      .getByRole("list", { name: "Hidden gems" })
      .getByRole("button", { name: /^Slow Horses/ }),
  ).toBeVisible();
});

test("a person TMDB cannot give shows the usual error, and Try again asks again", async ({
  page,
  errors,
}) => {
  const person = /\/api\/people\/1001$/;
  await refuse(page, errors, person, 502, "TMDB did not answer.");
  await go(page, "#/person/1001");
  await expect(
    page.getByRole("alert").filter({ hasText: "TMDB did not answer." }),
  ).toBeVisible();
  await page.unroute(person);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(
    page.getByRole("heading", { name: "Ryan Gosling", level: 1 }),
  ).toBeVisible();
});

test("a refused grab shows the API's reason and keeps the list", async ({
  page,
  errors,
}) => {
  await refuse(page, errors, /\/grab$/, 409, "That release is blocklisted.");
  await go(page, "#/title/movie-27205");
  const main = page.getByRole("main");
  await main.getByRole("button", { name: /^Inception, .*Releases$/ }).click();
  const table = main.getByRole("table", { name: /^Releases for/ });
  await table
    .getByRole("button", { name: /^Download/ })
    .first()
    .click();
  await expect(page.getByText("That release is blocklisted.")).toBeVisible();
  await expect(table).toBeVisible();
});

test("a source that is down says so and Try again asks again; no candidates offers to ask again", async ({
  page,
  errors,
}) => {
  const releases = /\/api\/titles\/movie-27205\/releases$/;
  await refuse(page, errors, releases, 502, "AIOStreams did not answer.");
  await go(page, "#/title/movie-27205");
  const main = page.getByRole("main");
  await main.getByRole("button", { name: /^Inception, .*Releases$/ }).click();
  await expect(main).toContainText("AIOStreams did not answer.");
  await page.unroute(releases);
  await page.route(releases, (r) =>
    r.fulfill({ json: { candidates: [], dropped: [] } }),
  );
  await main.getByRole("button", { name: "Try again" }).click();
  await expect(main.getByRole("table", { name: /^Releases for/ })).toHaveCount(
    0,
  );
  await expect(main.getByRole("button", { name: "Try again" })).toBeVisible();
});

test("a settings list that cannot be read says so and offers Try again", async ({
  page,
  errors,
}) => {
  await refuse(
    page,
    errors,
    /\/api\/settings$/,
    500,
    "Settings unreadable.",
    "GET",
  );
  await go(page, "#/settings");
  await expect(
    page.getByRole("alert").filter({ hasText: "Settings unreadable." }),
  ).toBeVisible();
  await page.unroute(/\/api\/settings$/);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("region", { name: "Sources" })).toBeVisible();
});

test("a profile field the API refuses shows its reason next to that field", async ({
  page,
  errors,
}) => {
  errors.allow(400, /\/api\/profiles$/);
  await page.route(/\/api\/profiles$/, (r) =>
    r.request().method() === "POST"
      ? r.fulfill({
          status: 400,
          json: {
            error: "Nothing was saved.",
            failures: [
              { key: "audioLanguages", message: 'unknown language "xx"' },
            ],
          },
        })
      : r.fallback(),
  );
  await go(page, "#/settings/new-profile");
  const fresh = page.getByRole("region", { name: "New profile" });
  await fresh.getByLabel("Name").fill("odd");
  await fresh.getByRole("button", { name: "Save profile" }).click();
  const reason = fresh.getByText('Unknown language "xx"');
  await expect(reason).toBeVisible();
  await expect(
    fresh.locator("fieldset", { hasText: 'Unknown language "xx"' }),
  ).toContainText("Audio languages");
  await expect(page.getByText(/Saved profile/)).toHaveCount(0);
});

test("a title the subtitles request fails for still loads, with no badges and no toast", async ({
  page,
  errors,
}) => {
  await refuse(page, errors, /\/subtitles$/, 502, "subfit did not answer.");
  await go(page, "#/title/movie-687163");
  await expect(
    page.getByRole("heading", { name: "Project Hail Mary", level: 1 }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /^Subtitles/ })).toHaveCount(0);
  await expect(toast(page)).toHaveCount(0);
});

test("an unknown title says so and offers to try again", async ({
  page,
  errors,
}) => {
  errors.allow(404, /\/api\/titles\/movie-9\/about$/);
  await go(page, "#/title/movie-9");
  await expect(page.getByRole("main")).toContainText("no such title");
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
});

test("a failed removal is said in words and the title stays; a refused profile change goes back", async ({
  page,
  errors,
}) => {
  await refuse(
    page,
    errors,
    /\/api\/titles\/movie-329865$/,
    500,
    "Removal failed.",
    "DELETE",
  );
  await refuse(
    page,
    errors,
    /\/api\/titles\/movie-329865$/,
    409,
    "That profile is gone.",
    "PATCH",
  );
  await go(page, "#/title/movie-329865");
  const main = page.getByRole("main");
  await main.getByRole("button", { name: "More actions" }).click();
  const picker = main.getByRole("combobox", { name: "Quality profile" });
  const before = await picker.inputValue();
  await refuse(
    page,
    errors,
    /\/api\/titles\/movie-329865(\/about)?$/,
    503,
    "marquee is restarting.",
    "GET",
  );
  await picker.selectOption(before === "everything" ? "default" : "everything");
  await expect(page.getByText("That profile is gone.")).toBeVisible();
  await expect(picker).toHaveValue(before);

  await main.getByRole("button", { name: "Remove…" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: /^Remove “Arrival”$/ })
    .click();
  await expect(page.getByText("Removal failed.")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Arrival", level: 1 }),
  ).toBeVisible();
});

test("a season monitor change that fails is said in words", async ({
  page,
  errors,
}) => {
  await refuse(
    page,
    errors,
    /\/seasons\/\d+$/,
    500,
    "Could not change the season.",
  );
  await go(page, "#/title/series-1408");
  await page.getByRole("button", { name: "Monitor season" }).click();
  await expect(page.getByText("Could not change the season.")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Monitor season" }),
  ).toHaveAttribute("aria-pressed", "true");
});
