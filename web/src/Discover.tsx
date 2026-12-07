import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Api } from "./api/client";
import type { TitleSummary } from "./api/types";
import { Cell } from "./Cell";
import {
  DECADES,
  GENRES,
  LANGUAGES,
  NO_FILTERS,
  RUNTIMES,
  SCORES,
  fitKind,
  isFiltered,
  queryOf,
  searchOf,
  type DiscoverFilters,
} from "./discover";
import { colsOf } from "./Library";
import { Notice } from "./Notice";
import { Say } from "./Skeleton";
import { EmptyState, ErrorState } from "./State";
import { useViewport } from "./useViewport";
import "./discover.css";

interface Props {
  api: Api;
  filters: DiscoverFilters;
  onFilters: (f: DiscoverFilters) => void;
  owned: ReadonlySet<string>;
  hidden: ReadonlySet<string>;
  onSelect: (title: TitleSummary, list: TitleSummary[], scope: string) => void;
}

interface Pages {
  key: string;
  items: TitleSummary[];
  page: number;
  total: number;
  status: "loading" | "ok" | "error";
  message?: string;
}

// The next page is asked for this far before the end of the grid comes into view, so scrolling rarely meets the end.
const AHEAD = "0px 0px 900px 0px";

const fresh = (key: string): Pages => ({
  key,
  items: [],
  page: 0,
  total: 1,
  status: "loading",
});

export function Discover({
  api,
  filters,
  onFilters,
  owned,
  hidden,
  onSelect,
}: Props) {
  const key = searchOf(filters);
  const [pages, setPages] = useState<Pages>(() => fresh(key));
  const [want, setWant] = useState(1);
  const end = useRef<HTMLDivElement>(null);
  const { width } = useViewport();
  const cols = colsOf(width);

  if (pages.key !== key) {
    setPages(fresh(key));
    setWant(1);
  }
  const current = pages.key === key ? pages : fresh(key);

  useEffect(() => {
    if (current.page >= want || current.status === "error") return;
    const ctl = new AbortController();
    const page = current.page + 1;
    api.discover(queryOf(filters, page), ctl.signal).then(
      (got) =>
        !ctl.signal.aborted &&
        setPages((p) => {
          if (p.key !== key || p.page !== page - 1) return p;
          const seen = new Set(p.items.map((t) => t.id));
          return {
            ...p,
            items: [...p.items, ...got.results.filter((t) => !seen.has(t.id))],
            page,
            total: got.totalPages,
            status: "ok",
          };
        }),
      (e) =>
        !ctl.signal.aborted &&
        !(e instanceof DOMException && e.name === "AbortError") &&
        setPages((p) =>
          p.key !== key
            ? p
            : {
                ...p,
                status: "error",
                message:
                  e instanceof Error ? e.message : "Something went wrong.",
              },
        ),
    );
    return () => ctl.abort();
    // filters is named by key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, key, want, current.page, current.status]);

  const more = current.page < current.total;
  const busy = current.page < want && current.status !== "error";

  useEffect(() => {
    const el = end.current;
    if (!el || !more || busy || typeof IntersectionObserver === "undefined")
      return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setWant(current.page + 1);
      },
      { rootMargin: AHEAD },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [more, busy, current.page]);

  const shown = useMemo(
    () =>
      current.items.filter(
        (t) => !t.inLibrary && !owned.has(t.id) && !hidden.has(t.id),
      ),
    [current.items, owned, hidden],
  );

  const retry = () => setPages((p) => ({ ...p, status: "loading" }));
  const clear = () => onFilters({ ...NO_FILTERS, kind: filters.kind });
  const first = current.page === 0;

  return (
    <div className="discover" aria-busy={busy}>
      <FilterStrip filters={filters} onFilters={onFilters} />
      {busy && <Say>Loading titles</Say>}
      {first && current.status === "error" ? (
        <ErrorState fit="area" action={{ label: "Try again", onClick: retry }}>
          {current.message}
        </ErrorState>
      ) : first ? (
        <ul
          className="tiles"
          aria-hidden="true"
          style={{ ["--cols" as string]: cols }}
        >
          {Array.from({ length: cols * 2 }, (_, i) => (
            <li key={i} className="sk sk-poster" />
          ))}
        </ul>
      ) : shown.length === 0 && !more ? (
        <EmptyState
          fit="area"
          action={
            isFiltered(filters)
              ? { label: "Clear filters", onClick: clear }
              : undefined
          }
        >
          {isFiltered(filters)
            ? "Nothing matches these filters."
            : "Nothing to discover right now."}
        </EmptyState>
      ) : (
        <ul
          className="tiles"
          aria-label="Discover results"
          data-list="discover"
          style={{ ["--cols" as string]: cols }}
        >
          {shown.map((t) => (
            <li key={t.id}>
              <Cell
                api={api}
                title={t}
                onSelect={(picked) => onSelect(picked, shown, "discover")}
              />
            </li>
          ))}
        </ul>
      )}
      {!first && current.status === "error" && (
        <Notice tone="error" action={{ label: "Try again", onClick: retry }}>
          {current.message}
        </Notice>
      )}
      {!first && more && current.status !== "error" && (
        <div ref={end} className="dv-end" aria-hidden="true">
          {busy && <span className="dv-spin" />}
        </div>
      )}
    </div>
  );
}

function FilterStrip({
  filters: f,
  onFilters,
}: {
  filters: DiscoverFilters;
  onFilters: (f: DiscoverFilters) => void;
}) {
  const set = (patch: Partial<DiscoverFilters>) =>
    onFilters(fitKind({ ...f, ...patch }));
  const num = (v: string) => (v === "" ? undefined : Number(v));

  return (
    <div className="dv-strip" role="group" aria-label="Discover filters">
      <div className="dv-kinds" role="group" aria-label="Movies or series">
        {(["movie", "series"] as const).map((k) => (
          <button
            key={k}
            type="button"
            className="dv-chip"
            aria-pressed={f.kind === k}
            onClick={() => set({ kind: k })}
          >
            {k === "movie" ? "Movies" : "Series"}
          </button>
        ))}
      </div>
      <i className="dv-rule" aria-hidden="true" />
      <Pick
        label="Genre"
        value={f.genre ?? ""}
        onChange={(v) =>
          set({ genre: (v || undefined) as DiscoverFilters["genre"] })
        }
      >
        {GENRES.filter((g) => f.kind === "movie" || !g.movieOnly).map((g) => (
          <option key={g.key} value={g.key}>
            {g.label}
          </option>
        ))}
      </Pick>
      <Pick
        label="Decade"
        value={f.decade === undefined ? "" : String(f.decade)}
        onChange={(v) => set({ decade: num(v) })}
      >
        {DECADES.map((d) => (
          <option key={d} value={d}>
            {d}s
          </option>
        ))}
      </Pick>
      <Pick
        label="Runtime"
        value={f.maxRuntime === undefined ? "" : String(f.maxRuntime)}
        onChange={(v) => set({ maxRuntime: num(v) })}
      >
        {RUNTIMES[f.kind].map((r) => (
          <option key={r.minutes} value={r.minutes}>
            {r.label}
          </option>
        ))}
      </Pick>
      <Pick
        label="Score"
        value={f.minScore === undefined ? "" : String(f.minScore)}
        onChange={(v) => set({ minScore: num(v) })}
      >
        {SCORES.map((s) => (
          <option key={s} value={s}>
            {s}+
          </option>
        ))}
      </Pick>
      <Pick
        label="Language"
        value={f.language ?? ""}
        onChange={(v) => set({ language: v || undefined })}
      >
        {LANGUAGES.map((l) => (
          <option key={l.code} value={l.code}>
            {l.label}
          </option>
        ))}
      </Pick>
      {f.kind === "movie" && (
        <button
          type="button"
          className="dv-chip"
          aria-pressed={f.streaming === true}
          onClick={() => set({ streaming: f.streaming ? undefined : true })}
        >
          Out to stream
        </button>
      )}
      {isFiltered(f) && (
        <button
          type="button"
          className="dv-clear link-btn"
          onClick={() => onFilters({ ...NO_FILTERS, kind: f.kind })}
        >
          Clear
        </button>
      )}
    </div>
  );
}

function Pick({
  label,
  value,
  onChange,
  children,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  children: ReactNode;
}) {
  return (
    <label className="dv-pick" data-set={value !== "" || undefined}>
      <span className="sr">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{`Any ${label.toLowerCase()}`}</option>
        {children}
      </select>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M7 10l5 5 5-5" />
      </svg>
    </label>
  );
}
