import { expect, test } from "vitest";

const files = import.meta.glob<string>("./*.css", {
  query: "?raw",
  import: "default",
  eager: true,
});
const sheets = Object.entries(files).map(([path, css]) => ({
  f: path.slice(2),
  css,
}));

const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");
const tokens = sheets.find((s) => s.f === "styles.css")!;

// Depth-first walk over the rule blocks, telling each style rule the at-rules around it.
function rules(css: string) {
  const out: { selector: string; body: string; within: string[] }[] = [];
  const walk = (text: string, within: string[]) => {
    let i = 0;
    while (i < text.length) {
      const open = text.indexOf("{", i);
      if (open < 0) break;
      let depth = 1;
      let j = open + 1;
      while (depth > 0 && j < text.length) {
        if (text[j] === "{") depth++;
        else if (text[j] === "}") depth--;
        j++;
      }
      const head = text
        .slice(i, open)
        .replace(/^[\s;}]*/, "")
        .trim();
      const body = text.slice(open + 1, j - 1);
      if (head.startsWith("@")) {
        if (/^@(media|supports|container|layer)/.test(head))
          walk(body, [...within, head]);
      } else out.push({ selector: head, body, within });
      i = j;
    }
  };
  walk(strip(css), []);
  return out;
}

test("hover styles apply only where the primary input can hover", () => {
  const loose = sheets.flatMap(({ f, css }) =>
    rules(css)
      .filter(
        (r) =>
          r.selector.includes(":hover") &&
          !r.within.some((w) => /\(hover:\s*hover\)/.test(w)),
      )
      .map((r) => `${f}: ${r.selector}`),
  );
  expect(loose).toEqual([]);
  const gated = sheets.flatMap(({ css }) =>
    rules(css).filter((r) => r.selector.includes(":hover")),
  );
  expect(gated.length).toBeGreaterThan(40);
});

test("font sizes come from the --text-* scale or a rem clamp, and none is below 12px", () => {
  const raw = sheets.flatMap(({ f, css }) =>
    [...strip(css).matchAll(/font-size:\s*([^;]+);/g)]
      .map((m) => m[1].trim())
      .filter(
        (v) =>
          !/^var\(--text-(xs|sm|md|lg)\)$/.test(v) &&
          !/^clamp\(/.test(v) &&
          !/^(inherit|1em|100%)$/.test(v) &&
          !/^min\(/.test(v),
      )
      .map((v) => `${f}: ${v}`),
  );
  expect(raw).toEqual([]);
  const sizes = [...strip(tokens.css).matchAll(/--text-\w+:\s*([\d.]+)rem/g)];
  expect(sizes).toHaveLength(4);
  for (const m of sizes)
    expect(parseFloat(m[1]) * 16).toBeGreaterThanOrEqual(12);
  expect(
    sheets.flatMap(({ f, css }) =>
      [...strip(css).matchAll(/font-size:\s*clamp\([^;]*px/g)].map(() => f),
    ),
  ).toEqual([]);
});

test("radii come from tokens", () => {
  const raw = sheets.flatMap(({ f, css }) =>
    [...strip(css).matchAll(/border-radius:\s*([^;]+);/g)]
      .map((m) => m[1].trim())
      .filter((v) => !/^(var\(--radius-[\w-]+\)|0|50%|inherit|\s)+$/.test(v))
      .map((v) => `${f}: ${v}`),
  );
  expect(raw).toEqual([]);
});

test("a shadow is a token, not a literal copy of one", () => {
  const raw = sheets.flatMap(({ f, css }) =>
    [...strip(css).matchAll(/box-shadow:\s*(\d+px \d+px \d+px[^;]*);/g)].map(
      (m) => `${f}: ${m[1]}`,
    ),
  );
  expect(raw).toEqual([]);
});

test("the always-dark bio dialog takes its colours from tokens and sizes itself in dvh", () => {
  const person = strip(sheets.find((s) => s.f === "person.css")!.css);
  expect(person).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  expect(person).not.toMatch(/rgba?\(/);
  expect(person).toMatch(/max-height:\s*min\(80dvh/);
});

test("the service marks are named tokens", () => {
  const ts = strip(sheets.find((s) => s.f === "title-screen.css")!.css);
  for (const name of ["--imdb", "--tmdb", "--rt"])
    expect(ts).toContain(`${name}:`);
});

test("a library cell draws one focus ring, on its art, not also on the button", () => {
  const css = sheets.find((s) => s.f === "styles.css")!.css;
  const off = rules(css).filter(
    (r) =>
      /(^|,)\s*\.page \.cell:focus-visible\s*(,|$)/.test(r.selector) &&
      /outline:\s*none/.test(r.body),
  );
  const bare = rules(css).filter(
    (r) =>
      /(^|,)\s*\.cell:focus-visible\s*(,|$)/.test(r.selector) &&
      /outline:\s*none/.test(r.body),
  );
  const inTs = rules(css).filter(
    (r) =>
      /(^|,)\s*\.ts \.cell:focus-visible\s*(,|$)/.test(r.selector) &&
      /outline:\s*none/.test(r.body),
  );
  expect(off).toHaveLength(1);
  expect(bare).toHaveLength(1);
  // The person page's cells sit in .ts, whose own button ring is more specific.
  expect(inTs).toHaveLength(1);
});
