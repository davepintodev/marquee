export interface Tint {
  h: number;
  s: number;
  mass: number;
}

const SIZE = 16;

export function tintFromPixels(data: ArrayLike<number>): Tint {
  let x = 0;
  let y = 0;
  let total = 0;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i] / 255;
    const g = data[i + 1] / 255;
    const b = data[i + 2] / 255;
    const max = Math.max(r, g, b);
    const chroma = max - Math.min(r, g, b);
    total += chroma;
    if (chroma < 0.08 || max < 0.2) continue;
    const hue =
      max === r
        ? ((g - b) / chroma) % 6
        : max === g
          ? (b - r) / chroma + 2
          : (r - g) / chroma + 4;
    const w = chroma * max;
    x += Math.cos((hue * Math.PI) / 3) * w;
    y += Math.sin((hue * Math.PI) / 3) * w;
  }
  const mass = Math.hypot(x, y);
  const s = Math.round(
    Math.min(
      52,
      Math.max(14, 12 + (total / Math.max(1, data.length / 4)) * 120),
    ),
  );
  const h =
    mass === 0
      ? 215
      : Math.round(((((Math.atan2(y, x) * 180) / Math.PI) % 360) + 360) % 360);
  return { h, s, mass };
}

export function mostColourful(tints: (Tint | null)[]): Tint | null {
  return tints.reduce<Tint | null>(
    (best, t) => (t && (!best || t.mass > best.mass) ? t : best),
    null,
  );
}

function draw(img: HTMLImageElement): Tint | null {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = SIZE;
    canvas.height = SIZE;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, SIZE, SIZE);
    return tintFromPixels(ctx.getImageData(0, 0, SIZE, SIZE).data);
  } catch {
    return null;
  }
}

const idle = (run: () => void) =>
  typeof requestIdleCallback === "function"
    ? requestIdleCallback(run, { timeout: 500 })
    : setTimeout(run, 0);

// The tile on screen already holds the picture, at whichever size srcset chose: a new Image would fetch it again.
function shownImage(src: string): HTMLImageElement | null {
  return document.querySelector<HTMLImageElement>(
    `img[src="${CSS.escape(src)}"]`,
  );
}

function sample(src: string): Promise<Tint | null> {
  return new Promise((resolve) => {
    const img = shownImage(src) ?? new Image();
    const done = () => idle(() => resolve(draw(img)));
    if (img.complete && img.src)
      return img.naturalWidth > 0 ? done() : resolve(null);
    img.addEventListener("load", done, { once: true });
    img.addEventListener("error", () => resolve(null), { once: true });
    if (!img.src) img.src = src;
  });
}

const LIMIT = 64;
const cache = new Map<string, Promise<Tint | null>>();

export function tintOf(src: string): Promise<Tint | null> {
  let t = cache.get(src);
  if (t) {
    cache.delete(src);
  } else {
    t = sample(src);
    if (cache.size >= LIMIT) cache.delete(cache.keys().next().value!);
  }
  cache.set(src, t);
  return t;
}
