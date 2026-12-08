import { useRef, useState } from "react";
import {
  NO_FILTERS,
  searchOf,
  switchKind,
  type DiscoverFilters,
} from "./discover";
import { FilterChip } from "./FilterChip";
import { IconDiscover, IconFilm, IconShelves, IconTv } from "./icons";
import { Tip } from "./Tip";
import { useViewport } from "./useViewport";
import type { Kind } from "./useStored";

// Up to this width the two view names do not fit on the strip's one row.
const NARROW = 580;

interface Props {
  // Discover's filters while Discover is the view, absent on the shelves.
  discover?: DiscoverFilters;
  onView: (discover: DiscoverFilters | undefined) => void;
  // The one kind the shelves are narrowed to. Discover always has one, in its filters.
  kind: Kind | null;
  onKind: (kind: Kind | null) => void;
}

export function ExploreControls({ discover, onView, kind, onKind }: Props) {
  const narrow = useViewport().width <= NARROW;

  // The last filters are kept for the way back from the shelves.
  const [lastFilters, setLastFilters] = useState<DiscoverFilters>(
    discover ?? NO_FILTERS,
  );
  if (discover && discover !== lastFilters) setLastFilters(discover);

  // Switching straight back gives back the filters the other kind had to drop, while nothing else changed in between.
  const back = useRef<{ from: DiscoverFilters; to: string }>(undefined);
  const toKind = (f: DiscoverFilters, k: Kind) => {
    if (k === f.kind) return;
    const b = back.current;
    const next =
      b && b.from.kind === k && b.to === searchOf(f)
        ? b.from
        : switchKind(f, k);
    back.current = { from: f, to: searchOf(next) };
    onView(next);
  };

  const view = (name: string, on: boolean, icon: React.ReactNode) => (
    <Tip text={narrow ? name : undefined}>
      <button
        type="button"
        aria-label={name}
        aria-pressed={on}
        onClick={() => {
          if (on) return;
          if (name === "Shelves") return onView(undefined);
          onView(
            kind && kind !== lastFilters.kind
              ? switchKind(lastFilters, kind)
              : lastFilters,
          );
        }}
      >
        {narrow ? icon : name}
      </button>
    </Tip>
  );

  return (
    <>
      <div className="seg views" role="group" aria-label="Explore by">
        {view("Shelves", !discover, <IconShelves />)}
        {view("Discover", !!discover, <IconDiscover />)}
      </div>
      <div className="strip-chips" role="group" aria-label="Movies or series">
        {(["movie", "series"] as const).map((k) => (
          <FilterChip
            key={k}
            word={k === "movie" ? "Movies" : "Series"}
            pressed={discover ? discover.kind === k : kind === k}
            onToggle={(on) =>
              discover ? toKind(discover, k) : onKind(on ? k : null)
            }
          >
            {k === "movie" ? <IconFilm /> : <IconTv />}
          </FilterChip>
        ))}
      </div>
    </>
  );
}
