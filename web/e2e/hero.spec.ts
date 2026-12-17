import {
  afterPaint,
  expect,
  go,
  test,
  type Locator,
  type Page,
} from "./fixtures";

// Reduced motion still gives every property a 0.01ms transition, so the
// hidden text is only fully transparent once the frame and transition settle.
async function motions(page: Page) {
  await afterPaint(page);
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a instanceof CSSTransition)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
}

// The lowest tenth of the contrast between an element's text colour and the
// pixels behind its lines, read from a screenshot with the hero's text hidden.
async function contrast(page: Page, target: Locator) {
  const text = await target.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const box = el.getBoundingClientRect();
    return {
      color: getComputedStyle(el).color,
      lines: [...range.getClientRects()]
        .filter((r) => r.width > 2 && r.top < box.bottom - 2)
        .map(({ x, y, width, height }) => ({ x, y, width, height })),
    };
  });
  const hidden = await page.addStyleTag({
    content: ".ts-info * { color: transparent !important; }",
  });
  await motions(page);
  const shot = (await page.screenshot({ scale: "css" })).toString("base64");
  await hidden.evaluate((style) => (style as HTMLStyleElement).remove());
  await motions(page);
  return page.evaluate(
    async ({ shot, text }) => {
      const img = new Image();
      img.src = `data:image/png;base64,${shot}`;
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext("2d")!;
      const luminance = (d: Uint8ClampedArray, i: number) => {
        const [r, g, b] = [d[i], d[i + 1], d[i + 2]].map((v) => {
          const c = v / 255;
          return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      ctx.fillStyle = text.color;
      ctx.fillRect(0, 0, 1, 1);
      const ink = luminance(ctx.getImageData(0, 0, 1, 1).data, 0);
      ctx.drawImage(img, 0, 0);
      const ratios: number[] = [];
      for (const line of text.lines) {
        const { data } = ctx.getImageData(
          Math.round(line.x),
          Math.round(line.y),
          Math.round(line.width),
          Math.round(line.height),
        );
        for (let i = 0; i < data.length; i += 4) {
          const back = luminance(data, i);
          ratios.push(
            (Math.max(ink, back) + 0.05) / (Math.min(ink, back) + 0.05),
          );
        }
      }
      ratios.sort((a, b) => a - b);
      return ratios[Math.floor(ratios.length / 10)];
    },
    { shot, text },
  );
}

const white =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 720" width="1280" height="720"><rect width="1280" height="720" fill="#fff"/></svg>';

for (const [name, hash] of [
  ["movie", "#/title/movie-687163"],
  ["series", "#/title/series-1408"],
  ["person", "#/person/1001"],
])
  test(`the ${name} page's name, facts and text stay readable over a white backdrop`, async ({
    page,
  }) => {
    let stubbed = 0;
    await page.route(/\/api\/images\/backdrop\//, (route) => {
      stubbed++;
      return route.fulfill({ contentType: "image/svg+xml", body: white });
    });
    // Long dates and birthplace must wrap inside the dark band, not run past it.
    await page.route(/\/api\/people\/1001$/, async (route) => {
      const response = await route.fetch();
      await route.fulfill({
        response,
        json: {
          ...(await response.json()),
          birthday: "1932-04-04",
          deathday: "1986-12-29",
          placeOfBirth:
            "Zavrazhye, Ivanovo Industrial Oblast, RSFSR, USSR [now Kostroma Oblast, Russia]",
        },
      });
    });
    for (const size of [
      { width: 390, height: 844 },
      { width: 1280, height: 800 },
    ]) {
      await page.setViewportSize(size);
      stubbed = 0;
      await go(page, hash);
      const hero = page.locator(".ts-hero");
      await expect(hero.locator(".ts-overview")).toBeVisible();
      const art = hero.locator(".ts-backdrop img").first();
      // srcset's w descriptor scales naturalWidth, so the stub's own width no longer shows it loaded.
      await expect
        .poll(() =>
          art.evaluate(
            (el) =>
              (el as HTMLImageElement).complete &&
              (el as HTMLImageElement).currentSrc.includes("/backdrop/") &&
              (el as HTMLImageElement).naturalWidth > 0,
          ),
        )
        .toBe(true);
      expect(stubbed).toBeGreaterThan(0);
      await expect(art).toHaveCSS("opacity", "1");
      for (const [part, min] of [
        ["h1", 3],
        [".ts-facts", 4.5],
        [".ts-overview", 4.5],
      ] as const)
        expect(
          await contrast(page, hero.locator(part)),
          `${part} at ${size.width}px`,
        ).toBeGreaterThanOrEqual(min);
    }
  });
