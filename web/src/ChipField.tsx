import { useEffect, useId, useRef, useState } from "react";
import { useSortable } from "./useSortable";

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

  const suggest = (needle: string) =>
    options.filter(
      (o) =>
        !items.some((x) => same(x, o.value)) &&
        (needle === "" ||
          o.value.toLowerCase().includes(needle) ||
          (o.hint?.toLowerCase().includes(needle) ?? false)),
    );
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
      <div
        className="pe-chipbox"
        data-invalid={error ? true : undefined}
        onPointerDown={(e) => {
          if (e.target === e.currentTarget) {
            e.preventDefault();
            input.current?.focus();
          }
        }}
      >
        {items.length > 0 && (
          <ul className="pe-chips" aria-label={legend}>
            {items.map((item, i) => {
              const h = sort.handle(item);
              return (
                <li
                  key={item}
                  {...sort.row(item)}
                  className="pe-chip"
                  data-value={item}
                >
                  {ordered && items.length > 1 ? (
                    <button
                      type="button"
                      className="pe-chip-rank"
                      aria-label={`Move ${item}, rank ${i + 1} of ${items.length}`}
                      ref={h.ref}
                      onKeyDown={h.onKeyDown}
                      onPointerDown={h.onPointerDown}
                      onPointerMove={h.onPointerMove}
                      onPointerUp={h.onPointerUp}
                      onPointerCancel={h.onPointerCancel}
                    >
                      {i + 1}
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
                </li>
              );
            })}
          </ul>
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
                <span>{o.value}</span>
                {o.hint && <span className="pe-option-hint">{o.hint}</span>}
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
