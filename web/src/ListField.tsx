import { useEffect, useId, useRef, useState } from "react";

interface Props {
  legend: string;
  addLabel: string;
  addButton: string;
  items: string[];
  onChange: (items: string[]) => void;
  announce: (message: string) => void;
  ordered?: boolean;
  options?: string[];
  hint?: string;
  error?: string;
}

export function ListField({
  legend,
  addLabel,
  addButton,
  items,
  onChange,
  announce,
  ordered,
  options,
  hint,
  error,
}: Props) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errId = `${id}-err`;
  const [pick, setPick] = useState("");
  const [from, setFrom] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const refocus = useRef<string | null>(null);
  const available = options?.filter((o) => !items.includes(o));
  const reorderable = ordered && items.length > 1;

  useEffect(() => {
    if (!refocus.current) return;
    buttons.current.get(refocus.current)?.focus();
    refocus.current = null;
  });

  const move = (i: number, to: number, key?: string) => {
    if (to < 0 || to >= items.length || to === i) return;
    const next = [...items];
    const [item] = next.splice(i, 1);
    next.splice(to, 0, item);
    onChange(next);
    announce(`${item} moved to position ${to + 1} of ${items.length}.`);
    if (key) refocus.current = `${item}:${key}`;
  };

  const add = () => {
    const value = pick.trim();
    setPick("");
    if (
      value === "" ||
      items.some((x) => x.toLowerCase() === value.toLowerCase())
    )
      return;
    onChange([...items, value]);
  };

  const describedBy =
    [hint && hintId, error && errId].filter(Boolean).join(" ") || undefined;
  const control = {
    id: `${id}-add`,
    "aria-label": addLabel,
    "aria-invalid": error ? true : undefined,
    "aria-describedby": describedBy,
    className: "sg-input pe-add-input",
  };

  return (
    <fieldset className="pe-field">
      <legend className="sg-label">{legend}</legend>
      {hint && (
        <p id={hintId} className="sg-desc">
          {hint}
        </p>
      )}
      <ul className="pe-items" aria-label={legend}>
        {items.map((item, i) => (
          <li
            key={item}
            className="pe-item"
            data-value={item}
            data-ordered={ordered || undefined}
            data-over={from !== null && over === i && from !== i}
            draggable={reorderable || undefined}
            onDragStart={(e) => {
              setFrom(i);
              e.dataTransfer?.setData("text/plain", item);
              if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
            }}
            onDragOver={(e) => {
              if (from === null) return;
              e.preventDefault();
              setOver(i);
            }}
            onDrop={(e) => {
              if (from === null) return;
              e.preventDefault();
              move(from, i);
              setFrom(null);
              setOver(null);
            }}
            onDragEnd={() => {
              setFrom(null);
              setOver(null);
            }}
          >
            {ordered && (
              <span className="pe-pos" aria-hidden="true">
                {i + 1}
              </span>
            )}
            <span className="pe-value">{item}</span>
            {ordered && (
              <>
                {(["up", "down"] as const).map((dir) => {
                  const to = dir === "up" ? i - 1 : i + 1;
                  const edge = to < 0 || to >= items.length;
                  return (
                    <button
                      key={dir}
                      ref={(el) => {
                        const k = `${item}:${dir}`;
                        if (el) buttons.current.set(k, el);
                        else buttons.current.delete(k);
                      }}
                      type="button"
                      className="pe-btn"
                      aria-label={`Move ${item} ${dir}`}
                      aria-disabled={edge}
                      onClick={() => !edge && move(i, to, dir)}
                    >
                      <svg viewBox="0 0 24 24" aria-hidden="true">
                        <path
                          d={dir === "up" ? "M6 15l6-6 6 6" : "M6 9l6 6 6-6"}
                        />
                      </svg>
                    </button>
                  );
                })}
              </>
            )}
            <button
              type="button"
              className="pe-btn"
              aria-label={`Remove ${item}`}
              onClick={() => onChange(items.filter((x) => x !== item))}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M7 7l10 10M17 7L7 17" />
              </svg>
            </button>
          </li>
        ))}
        {items.length === 0 && (
          <li className="pe-none" aria-hidden="true">
            None
          </li>
        )}
      </ul>
      <div className="pe-add">
        {available ? (
          <select
            {...control}
            value={pick}
            onChange={(e) => setPick(e.target.value)}
          >
            <option value="">Choose…</option>
            {available.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>
        ) : (
          <input
            {...control}
            type="text"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            value={pick}
            onChange={(e) => setPick(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              add();
            }}
          />
        )}
        <button
          type="button"
          className="bd-act"
          aria-label={addButton}
          onClick={add}
        >
          Add
        </button>
      </div>
      {error && (
        <p id={errId} className="sg-err">
          {error}
        </p>
      )}
    </fieldset>
  );
}
