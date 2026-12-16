import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Api } from "./api/client";
import { peek } from "./api/cache";
import type { TitleSummary } from "./api/types";
import { Cell } from "./Cell";
import {
  DECADES,
  GENRES,
  LANGUAGES,
  NO_FILTERS,
  RELEASES,
  RUNTIMES,
  SCORES,
  fitKind,
  isFiltered,
  queryOf,
  searchOf,
  type DiscoverFilters,
} from "./discover";
import { colsOf, tileSizes } from "./Library";
import { Notice } from "./Notice";
import { Pick } from "./Pick";
import { Say } from "./Skeleton";
import { EmptyState, ErrorState } from "./State";
import { useViewport } from "./useViewport";
import "./discover.css";
import { failed } from "./failure";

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

// The first page read on an earlier visit shows at once; the pages after it are asked for as before.
function remembered(api: Api, key: string, filters: DiscoverFilters): Pages {
  const first = peek(api).discover(queryOf(filters, 1));
  return first
    ? {
        key,
        items: first.results,
        page: 1,
        total: first.totalPages,
        status: "ok",
      }
    : fresh(key);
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
  const [pages, setPages] = useState<Pages>(() =>
    remembered(api, key, filters),
  );
  const [want, setWant] = useState(1);
  const end = useRef<HTMLDivElement>(null);
  const { width } = useViewport();
  const cols = colsOf(width);
  const sizes = tileSizes(width);

  if (pages.key !== key) {
    setPages(remembered(api, key, filters));
    setWant(1);
  }
  const current = pages.key === key ? pages : fresh(key);

  // filters is named by key.
  // biome-ignore lint/correctness/useExhaustiveDependencies: filters is named by key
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
                message: failed(e, "Couldn’t load titles. Try again."),
              },
        ),
    );
    return () => ctl.abort();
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

  const latest = useRef({ onSelect, shown });
  useEffect(() => {
    latest.current = { onSelect, shown };
  });
  const pick = useCallback(
    (t: TitleSummary) =>
      latest.current.onSelect(t, latest.current.shown, "discover"),
    [],
  );

  const retry = () => setPages((p) => ({ ...p, status: "loading" }));
  const clear = () => onFilters({ ...NO_FILTERS, kind: filters.kind });
  const first = current.page === 0;

  return (
    <div className="discover" aria-busy={busy}>
      <FilterStrip filters={filters} onFilters={onFilters} />
      {busy && <Say>Loading titles</Say>}
      <p className="sr" role="status">
        {first ? "" : shown.length === 1 ? "1 title" : `${shown.length} titles`}
      </p>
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
            ? "No titles match these filters."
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
              <Cell api={api} title={t} sizes={sizes} onSelect={pick} />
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
      <Pick
        label="Genre"
        value={f.genre ?? ""}
        options={GENRES.filter((g) => f.kind === "movie" || !g.movieOnly).map(
          (g) => ({ value: g.key, label: g.label }),
        )}
        onChange={(v) =>
          set({ genre: (v || undefined) as DiscoverFilters["genre"] })
        }
      />
      <Pick
        label="Decade"
        value={f.decade === undefined ? "" : String(f.decade)}
        options={DECADES.map((d) => ({ value: String(d), label: `${d}s` }))}
        onChange={(v) => set({ decade: num(v) })}
      />
      <Pick
        label="Runtime"
        value={f.maxRuntime === undefined ? "" : String(f.maxRuntime)}
        options={RUNTIMES[f.kind].map((r) => ({
          value: String(r.minutes),
          label: r.label,
        }))}
        onChange={(v) => set({ maxRuntime: num(v) })}
      />
      <Pick
        label="Score"
        value={f.minScore === undefined ? "" : String(f.minScore)}
        options={SCORES.map((s) => ({
          value: String(s),
          label: `Score ${s}+`,
        }))}
        onChange={(v) => set({ minScore: num(v) })}
      />
      <Pick
        label="Language"
        value={f.language ?? ""}
        options={LANGUAGES.map((l) => ({ value: l.code, label: l.label }))}
        onChange={(v) => set({ language: v || undefined })}
      />
      <Pick
        label="Release"
        none={RELEASES.out}
        value={f.release ?? ""}
        options={[{ value: "upcoming", label: RELEASES.upcoming }]}
        onChange={(v) =>
          set({ release: (v || undefined) as DiscoverFilters["release"] })
        }
      />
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
