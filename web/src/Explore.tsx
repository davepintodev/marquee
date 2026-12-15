import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import type { Api } from "./api/client";
import { peek } from "./api/cache";
import type { ExploreShelf, TitleSummary } from "./api/types";
import { Cell } from "./Cell";
import { Discover } from "./Discover";
import type { DiscoverFilters } from "./discover";
import type { Kind } from "./useStored";
import { calm } from "./motion";
import { EmptyState, ErrorState } from "./State";
import { ExploreSkeleton } from "./Skeleton";
import "./explore.css";
import { failed } from "./failure";

type Load =
  | { status: "loading" }
  | { status: "ok"; shelves: ExploreShelf[] }
  | { status: "error"; message: string };

interface Props {
  api: Api;
  owned: ReadonlySet<string>;
  // Titles marked not interested since this page loaded, and how many marks were undone since: an undo asks again, as the title may not be in the answer held.
  hidden: ReadonlySet<string>;
  undone: number;
  onSelect: (title: TitleSummary, list: TitleSummary[], scope: string) => void;
  // Discover's filters while Discover is the view, absent on the shelves.
  discover?: DiscoverFilters;
  onView: (discover: DiscoverFilters | undefined) => void;
  // The one kind the shelves are narrowed to, absent for both.
  kind: Kind | null;
}

// A page of a row is a little less than its width, so the poster that was last in view is still in view after the step.
const PAGE = 0.9;

export function Explore({
  api,
  owned,
  hidden,
  undone,
  onSelect,
  discover,
  onView,
  kind,
}: Props) {
  // Shelves read on an earlier visit show at once while they are asked for again.
  const [load, setLoad] = useState<Load>(() => {
    const shelves = peek(api).explore();
    return shelves ? { status: "ok", shelves } : { status: "loading" };
  });
  const [round, setRound] = useState(0);

  useEffect(() => {
    const ctl = new AbortController();
    api.explore(ctl.signal).then(
      (shelves) => !ctl.signal.aborted && setLoad({ status: "ok", shelves }),
      (e) =>
        !ctl.signal.aborted &&
        !(e instanceof DOMException && e.name === "AbortError") &&
        setLoad({
          status: "error",
          message: failed(e, "Couldn’t load Explore. Try again."),
        }),
    );
    return () => ctl.abort();
  }, [api, round, undone]);

  const shelves = useMemo(
    () =>
      load.status === "ok"
        ? load.shelves
            .map((s) => ({
              ...s,
              items: s.items.filter(
                (t) =>
                  !t.inLibrary &&
                  !owned.has(t.id) &&
                  !hidden.has(t.id) &&
                  (!kind || t.kind === kind),
              ),
            }))
            .filter((s) => s.items.length > 0)
        : [],
    [load, owned, hidden, kind],
  );

  return (
    <div className="explore" aria-label="Explore">
      {discover ? (
        <Discover
          api={api}
          filters={discover}
          onFilters={onView}
          owned={owned}
          hidden={hidden}
          onSelect={onSelect}
        />
      ) : (
        <div className="shelves" aria-busy={load.status === "loading"}>
          {load.status === "loading" && <ExploreSkeleton />}
          {load.status === "error" && (
            <ErrorState
              fit="area"
              action={{
                label: "Try again",
                onClick: () => {
                  setLoad({ status: "loading" });
                  setRound((n) => n + 1);
                },
              }}
            >
              {load.message}
            </ErrorState>
          )}
          {load.status === "ok" && shelves.length === 0 && (
            <EmptyState fit="area">
              {kind === "movie"
                ? "No movies to explore right now."
                : kind === "series"
                  ? "No series to explore right now."
                  : "Explore is empty right now. Try again later."}
            </EmptyState>
          )}
          {shelves.map((s) => (
            <Shelf key={s.id} api={api} shelf={s} onSelect={onSelect} />
          ))}
        </div>
      )}
    </div>
  );
}

function Shelf({
  api,
  shelf,
  onSelect,
}: {
  api: Api;
  shelf: ExploreShelf;
  onSelect: (title: TitleSummary, list: TitleSummary[], scope: string) => void;
}) {
  const row = useRef<HTMLUListElement>(null);
  const [edge, setEdge] = useState({ start: true, end: true });

  const measure = useCallback(() => {
    const r = row.current;
    if (!r) return;
    const start = r.scrollLeft <= 1;
    const end = r.scrollLeft + r.clientWidth >= r.scrollWidth - 1;
    setEdge((e) => (e.start === start && e.end === end ? e : { start, end }));
  }, []);

  useLayoutEffect(measure, [measure, shelf.items.length]);
  useEffect(() => {
    const r = row.current;
    if (!r || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(r);
    return () => ro.disconnect();
  }, [measure]);

  const step = (dir: 1 | -1) =>
    row.current?.scrollBy({
      left: dir * row.current.clientWidth * PAGE,
      behavior: calm() ? "auto" : "smooth",
    });

  const walk = (e: KeyboardEvent<HTMLUListElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    const to =
      e.key === "ArrowRight"
        ? 1
        : e.key === "ArrowLeft"
          ? -1
          : e.key === "Home"
            ? "first"
            : e.key === "End"
              ? "last"
              : null;
    if (to === null) return;
    const cells = [...e.currentTarget.querySelectorAll<HTMLElement>(".cell")];
    const at = cells.findIndex((c) => c === document.activeElement);
    if (at < 0) return;
    e.preventDefault();
    const next =
      to === "first"
        ? 0
        : to === "last"
          ? cells.length - 1
          : Math.min(cells.length - 1, Math.max(0, at + to));
    cells[next].focus();
  };

  return (
    <section className="shelf" aria-labelledby={`shelf-${shelf.id}`}>
      <header className="shelf-head">
        <div className="shelf-text">
          <h2 id={`shelf-${shelf.id}`} className="shelf-title">
            {shelf.label}
          </h2>
          <p className="shelf-reason">{shelf.reason}</p>
        </div>
        <div className="shelf-steps">
          <button
            type="button"
            className="shelf-step"
            aria-label={`Scroll ${shelf.label} left`}
            disabled={edge.start}
            onClick={() => step(-1)}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M15 6l-6 6 6 6" />
            </svg>
          </button>
          <button
            type="button"
            className="shelf-step"
            aria-label={`Scroll ${shelf.label} right`}
            disabled={edge.end}
            onClick={() => step(1)}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M9 6l6 6-6 6" />
            </svg>
          </button>
        </div>
      </header>
      <ul
        ref={row}
        className="shelf-row"
        aria-label={shelf.label}
        data-list={shelf.id}
        onScroll={measure}
        onKeyDown={walk}
      >
        {shelf.items.map((t) => (
          <li key={t.id}>
            <Cell
              api={api}
              title={t}
              onSelect={(picked) => onSelect(picked, shelf.items, shelf.id)}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}
