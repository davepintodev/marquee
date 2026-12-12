import { useEffect, useId, useRef, useState } from "react";
import { SortArea, SortItem, useSortable } from "./useSortable";

export interface Option {
  value: string;
  hint?: string;
}

interface Props {
  legend: string;
  inputLabel: string;
  items: string[];
  onChange: (items: string[]) => void;
  announce: (message: string) => void;
  options: Option[];
  // Typed text that is not an option is kept as typed; without it only options can be added.
  free?: boolean;
  ordered?: boolean;
  // Options are codes with a name (languages): the chosen ones show as a list by name, and suggestions lead with the name.
  named?: boolean;
  hint?: string;
  error?: string;
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export function ChipField({
  legend,
  inputLabel,
  items,
  onChange,
  announce,
  options,
  free,
  ordered,
  named,
  hint,
  error,
}: Props) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errId = `${id}-err`;
  const listId = `${id}-list`;
  const input = useRef<HTMLInputElement>(null);
  const removers = useRef(new Map<string, HTMLButtonElement>());
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const sort = useSortable({ items, onChange, announce, noun: "rank" });
  const refocus = useRef<string | null>(null);

  useEffect(() => {
    const want = refocus.current;
    if (want === null) return;
    refocus.current = null;
    (want === "" ? input.current : removers.current.get(want))?.focus();
  });

  const suggest = (needle: string) => {
    const found = options.filter(
      (o) =>
        !items.some((x) => same(x, o.value)) &&
        (needle === "" ||
          o.value.toLowerCase().includes(needle) ||
          (o.hint?.toLowerCase().includes(needle) ?? false)),
    );
    if (!named || needle === "") return found;
    return found
      .map((o, i) => ({ o, i, r: rankOf(o, needle) }))
      .sort((a, b) => a.r - b.r || a.i - b.i)
      .map((x) => x.o);
  };
  const nameOf = (v: string) =>
    options.find((o) => same(o.value, v))?.hint ?? "";
  const listRef = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (active < 0) return;
    listRef.current
      ?.querySelector<HTMLElement>(`[aria-selected="true"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [active]);
  const firstMatch = (needle: string) =>
    suggest(needle).findIndex(
      (o) => same(o.value, needle) || same(o.hint ?? "", needle),
    );
  const needle = text.trim().toLowerCase();
  const suggestions = suggest(needle);
  const showList = open && (suggestions.length > 0 || needle !== "");
  const activeId =
    showList && active >= 0 && active < suggestions.length
      ? `${id}-opt-${active}`
      : undefined;

  const add = (value: string) => {
    const v = value.trim();
    if (v === "") return;
    setText("");
    setActive(-1);
    if (items.some((x) => same(x, v))) {
      announce(`${v} is already in ${legend}.`);
      return;
    }
    onChange([...items, v]);
    announce(`Added ${v}.`);
  };

  const remove = (item: string, focusNext: boolean) => {
    const at = items.indexOf(item);
    const next = items.filter((x) => x !== item);
    onChange(next);
    announce(`Removed ${item}.`);
    if (focusNext) refocus.current = next[Math.min(at, next.length - 1)] ?? "";
  };

  const enter = () => {
    const pick = activeId ? suggestions[active] : undefined;
    if (pick) return add(pick.value);
    if (needle === "") return;
    const exact = options.find(
      (o) => same(o.value, needle) || same(o.hint ?? "", needle),
    );
    if (exact) return add(exact.value);
    if (free) return add(text);
    if (suggestions.length === 1) return add(suggestions[0].value);
  };

  const describedBy =
    [hint && hintId, error && errId].filter(Boolean).join(" ") || undefined;

  return (
    <fieldset className="pe-sec">
      <legend className="pe-sec-title">{legend}</legend>
      {hint && (
        <p id={hintId} className="pe-sec-hint">
          {hint}
        </p>
      )}
      {named && items.length > 0 && (
        <Area
          on={!!ordered}
          sort={sort}
          overlay={(item) => (
            <div className="pe-q-body pe-lifted">
              <span className="pe-q-rank">{sort.rankOf(item)}</span>
              <span className="pe-q-name">{nameOf(item) || item}</span>
              <code className="pe-code">{item}</code>
            </div>
          )}
        >
          <ol className="pe-qbox pe-picked" aria-label={legend}>
            {items.map((item, i) => {
              const h = sort.handle(item);
              const name = nameOf(item);
              return (
                <Item
                  key={item}
                  id={item}
                  sortable={ordered}
                  className="pe-q pe-q-slot"
                  data-value={item}
                  onKeyDown={sort.rowKeys(item)}
                >
                  <div className="pe-q-body">
                    {ordered && (
                      <>
                        <button
                          type="button"
                          className="pe-handle"
                          aria-label={`Move ${name || item}, rank ${i + 1} of ${items.length}`}
                          aria-disabled={items.length < 2 || undefined}
                          {...h}
                        >
                          <svg viewBox="0 0 24 24" aria-hidden="true">
                            <circle cx="9" cy="6" r="1.4" />
                            <circle cx="15" cy="6" r="1.4" />
                            <circle cx="9" cy="12" r="1.4" />
                            <circle cx="15" cy="12" r="1.4" />
                            <circle cx="9" cy="18" r="1.4" />
                            <circle cx="15" cy="18" r="1.4" />
                          </svg>
                        </button>
                        <span className="pe-q-rank" aria-hidden="true">
                          {sort.rankOf(item)}
                        </span>
                      </>
                    )}
                    <span className="pe-q-name">{name || item}</span>
                    {name && <code className="pe-code">{item}</code>}
                    <button
                      type="button"
                      className="pe-chip-x"
                      data-no-drag
                      aria-label={`Remove ${name || item}`}
                      ref={(el) => {
                        if (el) removers.current.set(item, el);
                        else removers.current.delete(item);
                      }}
                      onClick={() => remove(item, true)}
                      onKeyDown={(e) => {
                        if (e.key !== "Backspace" && e.key !== "Delete") return;
                        e.preventDefault();
                        remove(item, true);
                      }}
                    >
                      <svg viewBox="0 0 24 24" aria-hidden="true">
                        <path d="M7 7l10 10M17 7L7 17" />
                      </svg>
                    </button>
                  </div>
                </Item>
              );
            })}
          </ol>
        </Area>
      )}
      <div
        className="pe-chipbox"
        data-named={named || undefined}
        data-invalid={error ? true : undefined}
        onPointerDown={(e) => {
          if (e.target === e.currentTarget) {
            e.preventDefault();
            input.current?.focus();
          }
        }}
      >
        {!named && items.length > 0 && (
          <Area
            on={!!ordered}
            wrap
            sort={sort}
            overlay={(item) => (
              <span className="pe-chip pe-lifted">
                <span className="pe-chip-rank">{sort.rankOf(item)}</span>
                <span className="pe-chip-text">{item}</span>
              </span>
            )}
          >
            <ul className="pe-chips" aria-label={legend}>
              {items.map((item, i) => {
                const h = sort.handle(item);
                return (
                  <Item
                    key={item}
                    id={item}
                    sortable={ordered}
                    className="pe-chip"
                    data-value={item}
                    onKeyDown={sort.rowKeys(item)}
                  >
                    {ordered && items.length > 1 ? (
                      <button
                        type="button"
                        className="pe-chip-rank"
                        aria-label={`Move ${item}, rank ${i + 1} of ${items.length}`}
                        ref={h.ref}
                        onKeyDown={h.onKeyDown}
                      >
                        {sort.rankOf(item)}
                      </button>
                    ) : (
                      ordered && (
                        <span className="pe-chip-rank" aria-hidden="true">
                          1
                        </span>
                      )
                    )}
                    <span className="pe-chip-text">{item}</span>
                    <button
                      type="button"
                      className="pe-chip-x"
                      data-no-drag
                      aria-label={`Remove ${item}`}
                      ref={(el) => {
                        if (el) removers.current.set(item, el);
                        else removers.current.delete(item);
                      }}
                      onClick={() => remove(item, true)}
                      onKeyDown={(e) => {
                        if (e.key !== "Backspace" && e.key !== "Delete") return;
                        e.preventDefault();
                        remove(item, true);
                      }}
                    >
                      <svg viewBox="0 0 24 24" aria-hidden="true">
                        <path d="M7 7l10 10M17 7L7 17" />
                      </svg>
                    </button>
                  </Item>
                );
              })}
            </ul>
          </Area>
        )}
        <div className="pe-combo">
          <input
            ref={input}
            className="pe-combo-input"
            type="text"
            role="combobox"
            aria-label={inputLabel}
            aria-expanded={showList}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={activeId}
            aria-invalid={error ? true : undefined}
            aria-describedby={describedBy}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            enterKeyHint="done"
            placeholder={items.length === 0 ? "Type to add" : "Add"}
            value={text}
            onFocus={() => setOpen(true)}
            onBlur={() => {
              setOpen(false);
              setActive(-1);
            }}
            onChange={(e) => {
              const v = e.target.value.trim().toLowerCase();
              setText(e.target.value);
              setOpen(true);
              setActive(v === "" ? -1 : Math.max(0, firstMatch(v)));
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                setOpen(true);
                const n = suggestions.length;
                if (n === 0) return;
                setActive((a) =>
                  e.key === "ArrowDown"
                    ? (a + 1 + n) % n
                    : a <= 0
                      ? n - 1
                      : a - 1,
                );
              } else if (e.key === "Enter") {
                e.preventDefault();
                enter();
              } else if (e.key === "Escape" && (showList || text !== "")) {
                e.preventDefault();
                e.stopPropagation();
                if (showList) setOpen(false);
                else setText("");
                setActive(-1);
              } else if (
                e.key === "Backspace" &&
                text === "" &&
                items.length > 0
              ) {
                e.preventDefault();
                remove(items[items.length - 1], false);
              }
            }}
          />
          <ul
            ref={listRef}
            id={listId}
            role="listbox"
            aria-label={`${legend} suggestions`}
            className="pe-listbox"
            hidden={!showList}
          >
            {suggestions.map((o, i) => (
              <li
                key={o.value}
                id={`${id}-opt-${i}`}
                role="option"
                aria-selected={i === active}
                className="pe-option"
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => {
                  add(o.value);
                  refocus.current = "";
                }}
              >
                {named && o.hint ? (
                  <>
                    <span className="pe-option-name">
                      <Hit text={o.hint} needle={needle} />
                    </span>
                    <code className="pe-code">
                      <Hit text={o.value} needle={needle} />
                    </code>
                  </>
                ) : (
                  <>
                    <span>{o.value}</span>
                    {o.hint && <span className="pe-option-hint">{o.hint}</span>}
                  </>
                )}
              </li>
            ))}
            {suggestions.length === 0 && needle !== "" && (
              <li
                role="option"
                aria-selected={false}
                aria-disabled="true"
                className="pe-option pe-option-none"
              >
                {free
                  ? `Press Enter to add “${text.trim()}”`
                  : `No match for “${text.trim()}”`}
              </li>
            )}
          </ul>
        </div>
      </div>
      {error && (
        <p id={errId} className="sg-err">
          {error}
        </p>
      )}
    </fieldset>
  );
}

// Best first: the code itself, then names and codes that start with the text, then any that contain it.
function rankOf(o: Option, needle: string) {
  const v = o.value.toLowerCase();
  const n = (o.hint ?? "").toLowerCase();
  if (v === needle || n === needle) return 0;
  if (n.startsWith(needle) || v.startsWith(needle)) return 1;
  if (n.split(/[\s(]+/).some((w) => w.startsWith(needle))) return 2;
  return 3;
}

function Hit({ text, needle }: { text: string; needle: string }) {
  const at = needle === "" ? -1 : text.toLowerCase().indexOf(needle);
  if (at < 0) return text;
  return (
    <>
      {text.slice(0, at)}
      <mark className="pe-hit">{text.slice(at, at + needle.length)}</mark>
      {text.slice(at + needle.length)}
    </>
  );
}

type Sort = ReturnType<typeof useSortable>;

function Area({
  on,
  wrap,
  sort,
  overlay,
  children,
}: {
  on: boolean;
  wrap?: boolean;
  sort: Sort;
  overlay: (item: string) => React.ReactNode;
  children: React.ReactNode;
}) {
  if (!on) return children;
  return (
    <SortArea sort={sort} wrap={wrap} overlay={overlay}>
      {children}
    </SortArea>
  );
}

function Item({
  sortable,
  id,
  ...rest
}: { sortable?: boolean; id: string } & React.HTMLAttributes<HTMLLIElement>) {
  return sortable ? <SortItem id={id} {...rest} /> : <li {...rest} />;
}
