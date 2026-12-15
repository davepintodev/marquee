import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
} from "react";
import type { Api } from "./api/client";
import type { TitleSummary } from "./api/types";
import { Art } from "./Art";
import { Invite } from "./Invite";
import { tileName } from "./year";
import {
  carveWall,
  EDGE_INSET,
  nearestTile,
  snapTile,
  spreadTitles,
  tilesTouching,
} from "./wall/layout";
import { Tip } from "./Tip";

interface Props {
  api: Api;
  items: TitleSummary[] | null;
  width: number;
  height: number;
  onEnter: () => void;
  onSelect: (title: TitleSummary) => void;
  // False while the wall is hidden behind another screen, so its art is not fetched for nothing.
  art?: boolean;
}

export function Front({
  api,
  items,
  width,
  height,
  onEnter,
  onSelect,
  art = true,
}: Props) {
  const bleed = -EDGE_INSET;
  const w = width + 2 * bleed;
  const h = height + 2 * bleed;
  const { tiles, text, arrow } = useMemo(() => carveWall(w, h), [w, h]);
  const titles = items && items.length > 0 ? items : null;
  const placed = useMemo(() => {
    if (!titles) return null;
    return spreadTitles(tiles, titles.length).map((k, i) => {
      const t = titles[k];
      return {
        title: t,
        src: api.imageUrl(
          tiles[i].shape === "portrait" ? t.posterPath : t.backdropPath,
        ),
      };
    });
  }, [api, tiles, titles]);

  const origin = text ?? { x: w / 2, y: h / 2, w: 0, h: 0 };
  const ox = origin.x + origin.w / 2;
  const oy = origin.y + origin.h / 2;

  const rest = useMemo(
    () =>
      art && placed && text
        ? tilesTouching(tiles, text, bleed, width, height).map(
            (i) => placed[i].src,
          )
        : [],
    [art, placed, tiles, text, bleed, width, height],
  );

  const [hover, setHover] = useState<number | null>(null);
  // One layout read per frame, however fast the pointer reports.
  const frame = useRef<{ id: number; x: number; y: number; el: Element }>(null);
  useEffect(
    () => () => {
      if (frame.current) cancelAnimationFrame(frame.current.id);
    },
    [],
  );
  const track = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== "mouse" || (e.target as HTMLElement).closest(".slot"))
      return;
    if (frame.current) {
      frame.current.x = e.clientX;
      frame.current.y = e.clientY;
      return;
    }
    const at = { id: 0, x: e.clientX, y: e.clientY, el: e.currentTarget };
    at.id = requestAnimationFrame(() => {
      frame.current = null;
      const box = at.el.getBoundingClientRect();
      const i = nearestTile(tiles, at.x - box.left, at.y - box.top);
      setHover(i >= 0 ? i : null);
    });
    frame.current = at;
  };
  const leave = () => {
    if (frame.current) cancelAnimationFrame(frame.current.id);
    frame.current = null;
    setHover(null);
  };

  return (
    <div
      className="pwall"
      role="region"
      aria-label="Posters"
      aria-busy={items === null}
      style={{ left: -bleed, top: -bleed, width: w, height: h }}
      onPointerMove={track}
      onPointerLeave={leave}
    >
      {tiles.map((s, i) => {
        const r = Math.round(
          Math.hypot(s.x + s.w / 2 - ox, s.y + s.h / 2 - oy) * 0.5,
        );
        const style = { ...snapTile(s), "--r": r } as CSSProperties;
        if (!placed)
          return items === null ? (
            <div key={i} className="ptile pplaceholder" style={style} />
          ) : null;
        const { title: t, src } = placed[i];
        const label = tileName(t);
        return (
          <Tip key={i} text={label}>
            <button
              type="button"
              className="ptile"
              data-tid={t.id}
              data-shape={s.shape}
              style={style}
              aria-label={label}
              onClick={() => onSelect(t)}
            >
              <span className="ptile-frame">
                {art && (
                  <Art
                    src={src}
                    title={t.title}
                    year={t.year}
                    sizes={`${Math.ceil(s.w)}px`}
                    eager
                  />
                )}
              </span>
            </button>
          </Tip>
        );
      })}
      {placed && text && arrow && (
        <Invite
          onEnter={onEnter}
          rest={rest}
          pointerSrc={
            art && hover !== null ? (placed[hover]?.src ?? null) : null
          }
          textStyle={snapTile(text)}
          arrowStyle={snapTile(arrow)}
        />
      )}
    </div>
  );
}
