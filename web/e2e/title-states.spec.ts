import { quietStream, reshape } from "./reshape";
import { expect, go, test, type Page } from "./fixtures";

const about = (id: string) => new RegExp(`/api/titles/${id}/about$`);
const title = (id: string) => new RegExp(`/api/titles/${id}$`);

const GB = 1024 ** 3;
// Other specs pause, cancel and retry the fake's downloads; each test here
// draws its title's queue itself so it holds still.
async function moving(
  page: Page,
  id: string,
  name: string,
  badge: Record<string, unknown>,
  over: Record<string, unknown> = {},
) {
  await quietStream(page);
  let dl = {
    id: "dl-own",
    titleId: id,
    titleName: name,
    releaseName: `${name.replace(/ /g, ".")}.2160p.WEB-DL`,
    state: "downloading",
    percent: 40,
    bytesDone: 4 * GB,
    bytesTotal: 10 * GB,
    stalled: false,
    bytesPerSecond: 0,
    ...over,
  };
  await reshape(page, title(id), (t) => ({ ...t, badge }));
  await page.route(/\/api\/downloads$/, (r) =>
    r.request().method() === "GET"
      ? r.fulfill({ json: { paused: false, downloads: [dl] } })
      : r.fallback(),
  );
  await page.route(
    new RegExp(`/api/titles/${id}/downloads/(pause|resume)$`),
    (r) => {
      const pause = r.request().url().endsWith("/pause");
      dl = { ...dl, state: pause ? "paused" : "downloading" };
      return r.fulfill({ json: { downloads: [dl] } });
    },
  );
}

async function open(page: Page, id: string) {
  await go(page, `#/title/${id}`);
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { level: 1 })).toBeVisible();
  return main;
}

test("a broken cast photo shows initials, and the cast is one keyboard row", async ({
  page,
  errors,
}) => {
  errors.allow(404, /\/api\/images\/profile\/broken$/);
  await page.route(/\/api\/images\/profile\/broken$/, (r) =>
    r.fulfill({ status: 404, body: "" }),
  );
  await reshape(page, about("series-1408"), (a) => {
    const cast = a.cast as Record<string, unknown>[];
    return {
      ...a,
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
  const cast = main.getByRole("list", { name: "Cast" });
  await expect(cast.getByRole("listitem")).toHaveCount(15);
  await expect(cast).toHaveAttribute("tabindex", "0");
  await expect(cast.getByText("HL", { exact: true })).toBeVisible();
  await expect(main.getByRole("button", { name: /show all/i })).toHaveCount(0);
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

test("each step is a button named for what happened there: a tap opens its tip, Esc or blur puts it away, a second Esc leaves the page", async ({
  page,
}) => {
  await moving(page, "movie-157336", "Interstellar", {
    state: "downloading",
    label: "Downloading 40%",
    percent: 40,
  });
  const main = await open(page, "movie-157336");
  const dot = main
    .getByRole("region", { name: /^Progress of / })
    .getByRole("button", { name: /^Search, done · / });
  const tip = page.locator(".tip:not([hidden])");
  await dot.click();
  await expect(tip).toHaveText(/^Search · /);
  await page.keyboard.press("Escape");
  await expect(tip).toHaveCount(0);
  await expect(page).toHaveURL(/#\/title\/movie-157336$/);

  await dot.click();
  await expect(tip).toHaveCount(1);
  await main.getByRole("heading", { level: 1 }).click();
  await expect(tip).toHaveCount(0);

  await dot.focus();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(page).not.toHaveURL(/#\/title\//);
});
