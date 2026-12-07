import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import type { Api } from "./api/client";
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
  switchKind,
  type DiscoverFilters,
} from "./discover";
import { colsOf } from "./Library";
import { Notice } from "./Notice";
import { Say } from "./Skeleton";
import { EmptyState, ErrorState } from "./State";
import { useEscape } from "./useEscape";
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

  // Switching straight back gives back the filters the other kind had to drop, while nothing else changed in between.
  const back = useRef<{ from: DiscoverFilters; to: string }>(undefined);
  const toKind = (k: DiscoverFilters["kind"]) => {
    if (k === f.kind) return;
    const b = back.current;
    const next =
      b && b.from.kind === k && b.to === searchOf(f)
        ? b.from
        : switchKind(f, k);
    back.current = { from: f, to: searchOf(next) };
    onFilters(next);
  };

  return (
    <div className="dv-strip" role="group" aria-label="Discover filters">
      <div
        className="kinds dv-kinds"
        role="group"
        aria-label="Movies or series"
      >
        {(["movie", "series"] as const).map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={f.kind === k}
            onClick={() => toKind(k)}
          >
            {k === "movie" ? "Movies" : "Series"}
          </button>
        ))}
      </div>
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

interface Option {
  value: string;
  label: string;
}

// The list hangs off the body: the strip scrolls sideways, so anything inside it would be clipped.
// Its left edge sits this far left of the trigger so the option text lines up with the trigger's text.
const INSET = 9;
const GAP = 12;

// none names the empty value; without it the list starts with an "Any" row set apart from the options.
function Pick({
  label,
  none,
  value,
  options,
  onChange,
}: {
  label: string;
  none?: string;
  value: string;
  options: Option[];
  onChange: (v: string) => void;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const typed = useRef({ text: "", at: 0 });
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);

  const all = [
    { value: "", label: none ?? `Any ${label.toLowerCase()}` },
    ...options,
  ];
  const chosen = Math.max(
    0,
    all.findIndex((o) => o.value === value),
  );

  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  useEscape(open, close);

  const show = (at = chosen) => {
    setActive(at);
    setOpen(true);
  };

  const choose = (i: number) => {
    close();
    if (all[i].value !== value) onChange(all[i].value);
  };

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const t = trigger.current;
      const l = list.current;
      if (!t || !l) return;
      const r = t.getBoundingClientRect();
      const top = r.bottom + 6;
      const room = document.documentElement.clientWidth - l.offsetWidth - GAP;
      l.style.top = `${top}px`;
      l.style.left = `${Math.max(GAP, Math.min(r.left - INSET, room))}px`;
      l.style.maxHeight = `${Math.max(160, Math.min(360, window.innerHeight - top - GAP))}px`;
    };
    // A scroll moves the list with its trigger: opening one that sits past the strip's edge scrolls the strip itself.
    const follow = (e: Event) => {
      if (e.target instanceof Node && list.current?.contains(e.target)) return;
      const r = trigger.current?.getBoundingClientRect();
      if (
        !r ||
        r.bottom < 0 ||
        r.top > window.innerHeight ||
        r.right < 0 ||
        r.left > document.documentElement.clientWidth
      )
        setOpen(false);
      else place();
    };
    place();
    window.addEventListener("resize", place);
    document.addEventListener("scroll", follow, true);
    return () => {
      window.removeEventListener("resize", place);
      document.removeEventListener("scroll", follow, true);
    };
  }, [open]);

  useLayoutEffect(() => {
    const l = list.current;
    const el = l?.children[active] as HTMLElement | undefined;
    if (!open || !l || !el) return;
    if (el.offsetTop < l.scrollTop) l.scrollTop = el.offsetTop - 6;
    else if (el.offsetTop + el.offsetHeight > l.scrollTop + l.clientHeight)
      l.scrollTop = el.offsetTop + el.offsetHeight - l.clientHeight + 6;
  }, [open, active]);

  useEffect(() => {
    if (!open) return;
    const inside = (t: EventTarget | null) =>
      t instanceof Node &&
      (trigger.current?.contains(t) || list.current?.contains(t));
    const away = (e: Event) => !inside(e.target) && setOpen(false);
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  const seek = (ch: string) => {
    const now = Date.now();
    const t = typed.current;
    t.text = now - t.at > 700 ? ch : t.text + ch;
    t.at = now;
    const q = t.text.toLowerCase();
    // Pressing one letter again walks through the options that start with it.
    const again = [...q].every((c) => c === q[0]);
    const want = again ? q[0] : q;
    const from = (open ? active : chosen) + (again ? 1 : 0);
    for (let k = 0; k < all.length; k++) {
      const i = (from + k) % all.length;
      if (all[i].label.toLowerCase().startsWith(want)) return i;
    }
    return -1;
  };

  const onKey = (e: KeyboardEvent) => {
    const last = all.length - 1;
    if (!open) {
      if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) show();
      else if (e.key === "Home") show(0);
      else if (e.key === "End") show(last);
      else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const i = seek(e.key);
        if (i >= 0) show(i);
      } else return;
      e.preventDefault();
      return;
    }
    switch (e.key) {
      case "ArrowDown":
        setActive(Math.min(active + 1, last));
        break;
      case "ArrowUp":
        if (e.altKey) choose(active);
        else setActive(Math.max(active - 1, 0));
        break;
      case "Home":
      case "PageUp":
        setActive(0);
        break;
      case "End":
      case "PageDown":
        setActive(last);
        break;
      case "Enter":
      case " ":
        choose(active);
        break;
      case "Tab":
        setOpen(false);
        return;
      default: {
        if (e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey) return;
        const i = seek(e.key);
        if (i >= 0) setActive(i);
      }
    }
    e.preventDefault();
  };

  return (
    <>
      <button
        ref={trigger}
        type="button"
        role="combobox"
        className="dv-pick"
        data-set={value !== "" || undefined}
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? `${id}-list` : undefined}
        aria-activedescendant={open ? `${id}-${active}` : undefined}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={onKey}
        onBlur={(e) => {
          if (
            open &&
            e.relatedTarget instanceof Node &&
            !list.current?.contains(e.relatedTarget)
          )
            setOpen(false);
        }}
      >
        {all[chosen].label}
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M7 10l5 5 5-5" />
        </svg>
      </button>
      {open &&
        createPortal(
          <ul
            ref={list}
            id={`${id}-list`}
            className="dv-menu"
            data-any={none === undefined || undefined}
            role="listbox"
            aria-label={label}
            // Focus stays on the trigger, which names the active option, so a press here must not take it.
            onMouseDown={(e) => e.preventDefault()}
          >
            {all.map((o, i) => (
              <li
                key={o.value}
                id={`${id}-${i}`}
                role="option"
                aria-selected={i === chosen}
                data-active={i === active || undefined}
                onPointerMove={() => i !== active && setActive(i)}
                onClick={() => choose(i)}
              >
                {o.label}
                {i === chosen && (
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M5 12.5l4.5 4.5L19 7.5" />
                  </svg>
                )}
              </li>
            ))}
          </ul>,
          document.body,
        )}
    </>
  );
}
