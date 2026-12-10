import { reshape } from "./reshape";
import { expect, go, test, type Page } from "./fixtures";

const about = (id: string) => new RegExp(`/api/titles/${id}/about$`);
const title = (id: string) => new RegExp(`/api/titles/${id}$`);

async function open(page: Page, id: string) {
  await go(page, `#/title/${id}`);
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { level: 1 })).toBeVisible();
  return main;
}

test("with TMDB's score alone there is one mark, and with none no Scores list", async ({
  page,
}) => {
  await reshape(page, about("series-1408"), (a) => ({
    ...a,
    ratings: [{ source: "tmdb", score: 8.2, scale: 10, votes: 10 }],
  }));
  let main = await open(page, "series-1408");
  await expect(
    main.getByRole("list", { name: "Scores" }).getByRole("listitem"),
  ).toHaveCount(1);

  await page.unroute(about("series-1408"));
  await reshape(page, about("series-1408"), (a) => ({ ...a, ratings: [] }));
  main = await open(page, "series-1408");
  await expect(main.getByRole("heading", { name: "Cast" })).toBeVisible();
  await expect(main.getByRole("list", { name: "Scores" })).toHaveCount(0);
});

test("a similar title with no year shows no 0, a broken cast photo shows initials, and the cast is one keyboard row", async ({
  page,
  errors,
}) => {
  errors.allow(404, /\/api\/images\/profile\/broken$/);
  await page.route(/\/api\/images\/profile\/broken$/, (r) =>
    r.fulfill({ status: 404, body: "" }),
  );
  await reshape(page, about("series-1408"), (a) => {
    const similar = a.similar as Record<string, unknown>[];
    const cast = a.cast as Record<string, unknown>[];
    return {
      ...a,
      similar: [{ ...similar[0], title: "Marley", year: 0 }],
      cast: [
        { ...cast[0], profilePath: "/api/images/profile/broken" },
        ...Array.from({ length: 14 }, (_, i) => ({
          personId: 9000 + i,
          name: `Actor ${i}`,
          character: "",
        })),
      ],
    };
  });
  const main = await open(page, "series-1408");
  const marley = main.getByRole("button", { name: "Marley", exact: true });
  await expect(marley).toBeVisible();
  await expect(marley).not.toContainText("0");

  const cast = main.getByRole("list", { name: "Cast" });
  await expect(cast.getByRole("listitem")).toHaveCount(15);
  await expect(cast).toHaveAttribute("tabindex", "0");
  await expect(cast.getByText("HL", { exact: true })).toBeVisible();
  await expect(main.getByRole("button", { name: /show all/i })).toHaveCount(0);
});

test("the season tabs name what they show and own the episode list; a season with nothing missing says so", async ({
  page,
}) => {
  const main = await open(page, "series-1408");
  const selected = main.getByRole("tab", { selected: true });
  const label = (await selected.getAttribute("aria-label"))!;
  expect(label.startsWith((await selected.textContent())!)).toBe(true);
  expect(label).toMatch(/, season \d+, \d+ of \d+ downloaded$/);
  const panel = main.getByRole("tabpanel");
  await expect(selected).toHaveAttribute(
    "aria-controls",
    (await panel.getAttribute("id"))!,
  );
  await expect(panel).toHaveAttribute(
    "aria-labelledby",
    (await selected.getAttribute("id"))!,
  );

  const full = main.getByRole("tab", { name: /, (\d+) of \1 downloaded$/ });
  await full.first().click();
  await main
    .getByRole("button", { name: "Only episodes not downloaded" })
    .click();
  await expect(main.getByText("Every episode is downloaded.")).toBeVisible();
});

test("the '?' beside next try explains the attempts; Esc closes it first, then the open row, and the page stays", async ({
  page,
}) => {
  const main = await open(page, "series-1408");
  const history = main.getByRole("button", { name: "History" });
  await expect(history.locator(".fold-chev")).toHaveAttribute(
    "data-open",
    "false",
  );
  await history.click();
  await expect(history.locator(".fold-chev")).toHaveAttribute(
    "data-open",
    "true",
  );
  const info = main.getByRole("button", { name: "About these attempts" });
  await expect(info).toHaveAttribute("aria-expanded", "false");
  await info.click();
  await expect(info).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("tooltip")).toContainText(/^Tried \d+ releases/);
  await page.keyboard.press("Escape");
  await expect(info).toHaveAttribute("aria-expanded", "false");
  await expect(page).toHaveURL(/#\/title\/series-1408$/);

  await info.click();
  await page.mouse.click(5, 300);
  await expect(info).toHaveAttribute("aria-expanded", "false");

  const row = main.getByRole("tabpanel").getByRole("button").first();
  await row.click();
  await expect(row).toHaveAttribute("aria-expanded", "true");
  await info.click();
  await page.keyboard.press("Escape");
  await expect(info).toHaveAttribute("aria-expanded", "false");
  await expect(row).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(row).toHaveAttribute("aria-expanded", "false");
  await expect(page).toHaveURL(/#\/title\/series-1408$/);
});

test("a failure in History is a bold reason with a dot and no pill, and only a retryable one has a quiet Retry", async ({
  page,
}) => {
  const main = await open(page, "series-1408");
  await main.getByRole("button", { name: "History" }).click();
  const rows = main
    .getByRole("list", { name: "History" })
    .getByRole("listitem");
  const failed = rows.and(page.locator("[data-failed=true]"));
  await expect(failed.first()).toBeVisible();
  await expect(failed.first().locator("b").first()).toBeVisible();
  await expect(failed.locator(".badge, .reason, .pill")).toHaveCount(0);
  const retry = main
    .getByRole("list", { name: "History" })
    .getByRole("button", {
      name: /^Retry /,
    });
  await expect(retry.first()).toHaveClass(/link-btn/);
  await expect(retry.first().locator("svg")).toHaveCount(0);
  expect(await retry.count()).toBeLessThan(await failed.count());
});

test("a title never tried has no next try and no '?', and its History says nothing has happened", async ({
  page,
}) => {
  await reshape(page, title("series-1408"), (t) => ({
    ...t,
    nextSearchAt: null,
    history: [],
    historySummary: "",
  }));
  const main = await open(page, "series-1408");
  await expect(
    main.getByRole("button", { name: "About these attempts" }),
  ).toHaveCount(0);
  await main.getByRole("button", { name: "History" }).click();
  await expect(main.getByText("Nothing has happened yet.")).toBeVisible();
});

test("a dry-run movie shows the release marquee would grab and that nothing was downloaded", async ({
  page,
}) => {
  await reshape(page, title("movie-335984"), (t) => ({
    ...t,
    history: [
      {
        id: "w1",
        at: "2026-11-18T11:00:00Z",
        kind: "would_grab",
        titleId: "movie-335984",
        titleName: "Blade Runner 2049",
        message:
          "Would download Blade.Runner.2049.2017.2160p.WEB-DL. Dry run is on, so nothing was.",
        retryable: false,
      },
    ],
  }));
  const main = await open(page, "movie-335984");
  await expect(main.getByText("Dry run: nothing downloaded")).toBeVisible();
  await expect(
    main
      .getByText("Would download Blade.Runner.2049.2017.2160p.WEB-DL")
      .first(),
  ).toBeVisible();
});

test("after the remove question closes, browser Back leaves the page", async ({
  page,
}) => {
  await go(page, "#/grid");
  await page.evaluate(() => (location.hash = "#/title/series-1408"));
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { name: "House" })).toBeVisible();
  const more = main.getByRole("button", { name: "More actions" });
  await more.click();
  await expect(more).toHaveAttribute("aria-expanded", "true");
  await main.getByRole("button", { name: "Remove…" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Cancel" })
    .click();
  await page.goBack();
  await expect(page).toHaveURL(/#\/grid$/);
  await expect(
    page.getByRole("heading", { name: "House", level: 1 }),
  ).toHaveCount(0);
});

test("browser Back closes the ⋯ menu, gives focus to More actions and keeps the page", async ({
  page,
}) => {
  await go(page, "#/grid");
  await page.evaluate(() => (location.hash = "#/title/series-1408"));
  const main = page.getByRole("main");
  const more = main.getByRole("button", { name: "More actions" });
  await more.click();
  await expect(more).toHaveAttribute("aria-expanded", "true");
  await page.goBack();
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await expect(more).toBeFocused();
  await expect(page).toHaveURL(/#\/title\/series-1408$/);
});

test("a title with no year shows just its kind in the facts line", async ({
  page,
}) => {
  await reshape(page, title("movie-687163"), (t) => ({ ...t, year: 0 }));
  let main = await open(page, "movie-687163");
  await expect(main.locator(".ts-facts")).toHaveText(/^Movie/);
  await page.unroute(title("movie-687163"));
  await reshape(page, title("series-1408"), (t) => ({ ...t, year: 0 }));
  main = await open(page, "series-1408");
  await expect(main.locator(".ts-facts")).toHaveText(/^Series · /);
});

test("a series has the Trailer button and dialog; a title without a trailer has neither button nor player", async ({
  page,
}) => {
  await reshape(page, about("series-1408"), (a) => ({
    ...a,
    trailerKey: "abc123",
  }));
  let main = await open(page, "series-1408");
  await main.getByRole("button", { name: "Trailer" }).click();
  await expect(
    page.getByRole("dialog", { name: "Trailer: House" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");

  for (const id of ["movie-687163", "movie-1233413"]) {
    await reshape(page, about(id), (a) => ({ ...a, trailerKey: null }));
    main = await open(page, id);
    await expect(main.getByRole("list", { name: "Scores" })).toBeVisible();
    await expect(main.getByRole("button", { name: /trailer/i })).toHaveCount(0);
  }
});

const actions = (main: import("@playwright/test").Locator) =>
  main
    .locator(".ts-actions button:not(.ts-fold-panel button)")
    .evaluateAll((bs) =>
      bs
        .filter((b) => !b.closest(".ts-fold-panel"))
        .map((b) => b.getAttribute("aria-label") ?? b.textContent)
        .filter((name) => name !== "Trailer"),
    );

test("a monitored title with no badge leads with Search now; an unmonitored one leads with Monitor and monitors on the press", async ({
  page,
}) => {
  await reshape(page, title("movie-335984"), (t) => ({
    ...t,
    badge: { state: "missing", label: "Not monitored" },
  }));
  let main = await open(page, "movie-335984");
  await expect
    .poll(() => actions(main))
    .toEqual(["Search now", "Monitored", "More actions"]);

  main = await open(page, "movie-27205");
  await expect.poll(() => actions(main)).toEqual(["Monitor", "More actions"]);
  await main.getByRole("button", { name: "Monitor", exact: true }).click();
  const toggle = main.getByRole("button", { name: "Monitored" });
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await toggle.click();
  await expect(
    main.getByRole("button", { name: "Monitor", exact: true }),
  ).toBeVisible();
});

test("a stalled download leads with Try another and says on its row that no data came", async ({
  page,
}) => {
  const main = await open(page, "movie-329865");
  await expect.poll(async () => (await actions(main))[0]).toBe("Try another");
  const progress = main.getByRole("region", { name: "Progress of Arrival" });
  await expect(main.getByText("No data from this release")).toBeVisible();
  await expect(
    progress.getByRole("button", { name: "Try another" }),
  ).toBeVisible();
});

test("a downloading movie names its release, shows its progress, leads with Pause and Resume, and Cancel download is in its menu only", async ({
  page,
}) => {
  let main = await open(page, "movie-157336");
  const progress = main.getByRole("region", {
    name: "Progress of Interstellar",
  });
  await expect(progress.getByText(/^Interstellar\./)).toBeVisible();
  await expect(
    main.getByRole("progressbar", { name: "Download" }),
  ).toHaveAttribute("aria-valuenow", /^\d+$/);
  await main.getByRole("button", { name: "Pause", exact: true }).click();
  await main.getByRole("button", { name: "Resume", exact: true }).click();
  await expect(
    main.getByRole("button", { name: "Pause", exact: true }),
  ).toBeVisible();
  await main.getByRole("button", { name: "More actions" }).click();
  await expect(
    main.getByRole("button", { name: "Cancel download" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");

  main = await open(page, "movie-687163");
  await main.getByRole("button", { name: "More actions" }).click();
  await expect(
    main.getByRole("button", { name: "Cancel download" }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");

  main = await open(page, "series-1668");
  await expect.poll(async () => (await actions(main))[0]).toBe("Pause");

  main = await open(page, "movie-1233413");
  await expect(
    main.getByRole("button", { name: "Add", exact: true }),
  ).toBeVisible();
  await expect(main.getByRole("region", { name: /^Progress of / })).toHaveCount(
    0,
  );
});
