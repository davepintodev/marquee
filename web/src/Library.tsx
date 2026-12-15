import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  type ReactNode,
} from "react";
import type { Api } from "./api/client";
import type { TitleSummary } from "./api/types";
import { Cell, PHONE_MAX, TILE_MAX } from "./Cell";
import { IconFilm, IconTv } from "./icons";
import { FilterChip } from "./FilterChip";
import { StateFilter } from "./StateFilter";
import { countStates, STATES, STATE_WORD, stateOf, type State } from "./states";
import { KINDS, useStored, type Kind } from "./useStored";
import { useViewport } from "./useViewport";
import { EmptyState } from "./State";
import { Say, Sk } from "./Skeleton";
import "./skeleton.css";
import "./strip.css";

function noneLine(state: State | null, kind: Kind | null) {
  const noun = kind ? NOUN[kind] : "titles";
  if (state === "downloading")
    return kind
      ? `No ${noun} are downloading right now.`
      : "Nothing is downloading right now.";
  if (state) return `No “${STATE_WORD[state]}” ${noun}.`;
  return kind ? `No ${noun} yet.` : "Nothing here yet.";
}

const NOUN: Record<Kind, string> = { movie: "movies", series: "series" };

// Rows below the first screenful share one delay, so a long library never leaves its lower rows blank for seconds.
const STAGGER_ROWS = 4;

export function colsOf(width: number) {
  const w = Math.min(width, 1760);
  const target = Math.min(TILE_MAX, Math.max(150, w / 6));
  return Math.max(2, Math.round((w - 32 + 16) / (target + 16)));
}

// The width one tile gets in a grid of colsOf(width) columns: the stage's side margin (--edge) and the 16px column gap leave the rest, and the stage stops growing at 1760px.
export function tileSizes(width: number) {
  const edge = width <= PHONE_MAX ? 12 : 16;
  const inner = Math.min(width - 2 * edge, 1760);
  const cols = colsOf(width);
  return `${Math.ceil((inner - (cols - 1) * 16) / cols)}px`;
}

interface Props {
  api: Api;
  items: TitleSummary[] | null;
  onSelect?: (title: TitleSummary, list: TitleSummary[], scope: string) => void;
  notice?: ReactNode;
  active?: boolean;
  // The titles whose bytes are arriving right now, null while that is not yet known.
  moving?: ReadonlySet<string> | null;
  // Explore is a place of its own with an address, so the strip shows it from outside and hands over the content.
  exploring?: boolean;
  explore?: ReactNode;
  // Explore's own controls, which take the filters' place in the strip.
  exploreControls?: ReactNode;
  onExplore?: () => void;
  onLeaveExplore?: () => void;
  art?: boolean;
}

export const Library = memo(function Library({
  api,
  items,
  onSelect,
  notice,
  active = true,
  moving = null,
  exploring = false,
  explore,
  exploreControls,
  onExplore,
  onLeaveExplore,
  art = true,
}: Props) {
  const [state, setState] = useStored("marquee.library.state", STATES);
  const [kind, setKind] = useStored("marquee.library.kind", KINDS);
  const { width } = useViewport();
  const cols = colsOf(width);
  const sizes = tileSizes(width);
  const owned = useMemo(
    () => (items ?? []).filter((t) => t.inLibrary),
    [items],
  );
  // Each control counts what choosing it would show, given the other's choice.
  const ofKind = owned.filter((t) => !kind || t.kind === kind);
  const ofState = owned.filter((t) => !state || stateOf(t, moving) === state);
  const shown = ofState.filter((t) => !kind || t.kind === kind);
  // One handler for every tile, so a tile redraws only when its own title changes; it still opens on the
  // list as it is now.
  const latest = useRef({ onSelect, shown });
  useEffect(() => {
    latest.current = { onSelect, shown };
  });
  const pick = useCallback(
    (t: TitleSummary) =>
      latest.current.onSelect?.(t, latest.current.shown, "library"),
    [],
  );
  const unknown =
    (state === "downloading" || state === "wanted") && moving === null;
  const loaded = items !== null && (items.length > 0 || exploring);

  const slot = (i: number) => ({
    ["--d" as string]:
      (i % cols) * 45 + Math.min(Math.floor(i / cols), STAGGER_ROWS) * 70,
  });

  return (
    <div
      className="library"
      role="region"
      aria-label="Library"
      aria-busy={items === null}
    >
      {loaded && (
        <>
          <div className="libstrip">
            <div className="seg places" role="group" aria-label="Show">
              <button
                type="button"
                aria-current={exploring ? undefined : "page"}
                onClick={() => exploring && onLeaveExplore?.()}
              >
                Library <span>{owned.length}</span>
              </button>
              <button
                type="button"
                aria-current={exploring ? "page" : undefined}
                onClick={() => onExplore?.()}
              >
                Explore
              </button>
            </div>
            <i className="strip-sep" aria-hidden="true" />
            {exploring ? (
              exploreControls
            ) : (
              <div
                className="strip-chips"
                role="group"
                aria-label="Filter the library"
              >
                <FilterChip
                  word="Movies"
                  count={ofState.filter((t) => t.kind === "movie").length}
                  pressed={kind === "movie"}
                  onToggle={(on) => setKind(on ? "movie" : null)}
                >
                  <IconFilm />
                </FilterChip>
                <FilterChip
                  word="Series"
                  count={ofState.filter((t) => t.kind === "series").length}
                  pressed={kind === "series"}
                  onToggle={(on) => setKind(on ? "series" : null)}
                >
                  <IconTv />
                </FilterChip>
                <StateFilter
                  value={state}
                  total={ofKind.length}
                  counts={countStates(ofKind, moving)}
                  onChange={setState}
                />
              </div>
            )}
          </div>
        </>
      )}
      {exploring ? (
        <>
          {!loaded && (
            <div className="sk-chips" aria-hidden="true">
              {[44, 60, 84, 56].map((w, i) => (
                <Sk key={i} shape="line" width={w} />
              ))}
            </div>
          )}
          {explore}
        </>
      ) : loaded ? (
        unknown ? null : shown.length === 0 ? (
          <EmptyState fit="area">{noneLine(state, kind)}</EmptyState>
        ) : (
          <ul
            className="tiles"
            aria-label="Library titles"
            data-list="library"
            style={{ ["--cols" as string]: cols }}
          >
            {shown.map((t, i) => (
              <li key={t.id} style={slot(i)}>
                <Cell
                  api={api}
                  title={t}
                  art={art}
                  sizes={sizes}
                  onSelect={pick}
                />
              </li>
            ))}
          </ul>
        )
      ) : !active ? null : items === null ? (
        <>
          <Say>Loading the library</Say>
          <div className="sk-chips" aria-hidden="true">
            {[44, 60, 84, 56].map((w, i) => (
              <Sk key={i} shape="line" width={w} />
            ))}
          </div>
          <ul
            className="tiles"
            aria-hidden="true"
            style={{ ["--cols" as string]: cols }}
          >
            {Array.from({ length: cols * 2 }, (_, i) => (
              <li key={i} className="sk sk-poster" />
            ))}
          </ul>
        </>
      ) : (
        notice
      )}
    </div>
  );
});
