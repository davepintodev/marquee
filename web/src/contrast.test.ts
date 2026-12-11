import { describe, expect, it } from "vitest";
import stylesCss from "./styles.css?raw";
import stripCss from "./strip.css?raw";

type Rgb = [number, number, number];

const AA = 4.5;

function tokens(block: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of block.matchAll(/--([a-z-]+):\s*(#[0-9a-f]{6})\s*;/gi)) {
    out[m[1]] = m[2].toLowerCase();
  }
  return out;
}

const dark = tokens(stylesCss.slice(0, stylesCss.indexOf("@media")));

const rgb = (hex: string): Rgb =>
  [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;

const mix = (top: Rgb, over: Rgb, share: number): Rgb =>
  top.map((v, i) => v * share + over[i] * (1 - share)) as Rgb;

function luminance([r, g, b]: Rgb): number {
  const f = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

function ratio(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// Text sits on the page or on the deepest fill a row or segment draws under it (fg at 8%).
const surfaces = (t: Record<string, string>) => ({
  "--bg": rgb(t.bg),
  "--bg + 8% --fg": mix(rgb(t.fg), rgb(t.bg), 0.08),
});

describe("text colours", () => {
  for (const name of ["warn", "ok", "mute"]) {
    it(`--${name} reaches ${AA}:1 on every strip surface`, () => {
      for (const colour of Object.values(surfaces(dark))) {
        expect(ratio(rgb(dark[name]), colour)).toBeGreaterThanOrEqual(AA);
      }
    });
  }
});

describe("filter counts", () => {
  it("counts are not dimmed with opacity", () => {
    for (const selector of [".seg button span", ".state-count"]) {
      const rule = new RegExp(
        `${selector.replace(".", "\\.")}\\s*\\{([^}]*)\\}`,
      ).exec(stripCss);
      expect(rule, selector).not.toBeNull();
      expect(rule![1], selector).not.toMatch(/opacity/);
    }
  });
});
