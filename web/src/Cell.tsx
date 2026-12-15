import { memo, useRef } from "react";
import type { Api } from "./api/client";
import type { TitleSummary } from "./api/types";
import { Art } from "./Art";
import { said, shapeOf } from "./cellState";
import { Dot } from "./Dot";
import { Meter, StateLine } from "./Meter";
import { Tip } from "./Tip";
import { metaOf, tileName } from "./year";

interface Props {
  api: Api;
  title: TitleSummary;
  markOwned?: boolean;
  note?: string;
  onSelect?: (title: TitleSummary) => void;
  art?: boolean;
  sizes?: string;
}

// The widest a grid tile grows (colsOf).
export const TILE_MAX = 280;
// The phone breakpoint the stylesheets use.
export const PHONE_MAX = 640;
// For surfaces that do not know their tile's width (shelves, search results, a person's credits): an upper bound, 50vw on a phone and the widest a tile grows elsewhere. The library and Discover grids pass their real slot width.
const TILE_SIZES = `(max-width: ${PHONE_MAX}px) 50vw, ${TILE_MAX}px`;

export const Cell = memo(function Cell({
  api,
  title: t,
  markOwned,
  note,
  onSelect,
  art = true,
  sizes = TILE_SIZES,
}: Props) {
  const cell = useRef<HTMLButtonElement>(null);
  const label = tileName(t);
  const badge = t.inLibrary ? t.badge : undefined;
  const shape = badge && shapeOf(badge.state);
  return (
    <button
      ref={cell}
      type="button"
      className="cell"
      data-tid={t.id}
      aria-label={label}
      onClick={() => onSelect?.(t)}
    >
      <span className="cell-art">
        {art && (
          <Art
            src={api.imageUrl(t.posterPath)}
            title={t.title}
            year={t.year}
            sizes={sizes}
          />
        )}
        {badge && shape && (
          <Tip text={said(badge, t.nextSearchAt)} glyph host={cell}>
            <span className="cell-dot" data-state={badge.state}>
              <Dot shape={shape} percent={badge.percent} />
            </span>
          </Tip>
        )}
        <Meter title={t} />
      </span>
      <span className="cell-name">{t.title}</span>
      <span className="cell-meta">{metaOf(t)}</span>
      {note && <span className="cell-note">{note}</span>}
      {markOwned && <StateLine title={t} />}
    </button>
  );
});
