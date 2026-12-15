import { useRef } from "react";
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
  // False while the cell sits hidden behind the wall, so its poster is not fetched for nothing.
  art?: boolean;
}

// A tile is 150-280px wide (colsOf), or half a phone's width.
const TILE_SIZES = "(max-width: 640px) 50vw, 280px";

export function Cell({
  api,
  title: t,
  markOwned,
  note,
  onSelect,
  art = true,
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
            sizes={TILE_SIZES}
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
}
