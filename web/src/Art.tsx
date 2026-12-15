import { useState } from "react";

// The sizes the image route serves for each kind (see the contract's getImage).
const TIERS = { poster: [185, 342, 500], backdrop: [780, 1280] } as const;

function kindOf(src: string): keyof typeof TIERS | null {
  const m = /\/api\/images\/(poster|backdrop)\//.exec(src);
  return m ? (m[1] as keyof typeof TIERS) : null;
}

export function sized(src: string, w: number) {
  return `${src}${src.includes("?") ? "&" : "?"}w=w${w}`;
}

export function srcSetOf(src: string): string | undefined {
  const kind = kindOf(src);
  return kind
    ? TIERS[kind].map((w) => `${sized(src, w)} ${w}w`).join(", ")
    : undefined;
}

export function Art({
  src,
  title,
  year,
  sizes,
  eager = false,
}: {
  src: string;
  title: string;
  year: number;
  sizes?: string;
  eager?: boolean;
}) {
  const [brokenSrc, setBrokenSrc] = useState<string | null>(null);
  if (brokenSrc === src) {
    return (
      <span className="art-fallback">
        {title}
        {year > 0 && <small>{year}</small>}
      </span>
    );
  }
  const srcSet = sizes ? srcSetOf(src) : undefined;
  return (
    <img
      // React sets attributes in this order; the browser starts a fetch as soon as src is set, so it goes last.
      loading={eager ? "eager" : "lazy"}
      fetchPriority={eager ? "high" : undefined}
      decoding="async"
      srcSet={srcSet}
      sizes={srcSet ? sizes : undefined}
      src={src}
      alt=""
      draggable={false}
      onError={() => setBrokenSrc(src)}
    />
  );
}
