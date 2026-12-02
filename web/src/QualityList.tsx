import { useEffect, useId, useRef } from "react";
import { QUALITIES } from "./profileOptions";
import { useSortable } from "./useSortable";

interface Props {
  accepted: string[];
  onChange: (accepted: string[]) => void;
  announce: (message: string) => void;
  error?: string;
}

export function QualityList({ accepted, onChange, announce, error }: Props) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errId = `${id}-err`;
  const off = QUALITIES.filter((q) => !accepted.includes(q));
  const sort = useSortable({
    items: accepted,
    onChange,
    announce,
    noun: "rank",
  });
  const switches = useRef(new Map<string, HTMLInputElement>());
  const refocus = useRef<string | null>(null);
  useEffect(() => {
    const q = refocus.current;
    if (!q) return;
    refocus.current = null;
    switches.current.get(q)?.focus();
  });

  const toggle = (q: string, on: boolean) => {
    refocus.current = q;
    if (on) {
      onChange([...accepted, q]);
      announce(
        `${q} on, ranked ${accepted.length + 1} of ${accepted.length + 1}.`,
      );
    } else {
      onChange(accepted.filter((x) => x !== q));
      announce(`${q} off.`);
    }
  };

  const toggleRef = (q: string) => (el: HTMLInputElement | null) => {
    if (el) switches.current.set(q, el);
    else switches.current.delete(q);
  };

  return (
    <fieldset
      className="pe-sec"
      aria-describedby={[hintId, error && errId].filter(Boolean).join(" ")}
    >
      <legend className="pe-sec-title">Qualities</legend>
      <p id={hintId} className="pe-sec-hint">
        Releases are ranked best first; a quality that is off is never
        downloaded. Drag a handle, or focus it and press ↑ or ↓.
      </p>
      <div className="pe-qbox" data-invalid={error ? true : undefined}>
        <ol className="pe-qlist" aria-label="Accepted qualities, best first">
          {accepted.map((q, i) => {
            const h = sort.handle(q);
            return (
              <li key={q} {...sort.row(q)} className="pe-q" data-value={q}>
                <button
                  type="button"
                  className="pe-handle"
                  aria-label={`Move ${q}, rank ${i + 1} of ${accepted.length}`}
                  aria-disabled={accepted.length < 2 || undefined}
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
                  {i + 1}
                </span>
                <span className="pe-q-name">{q}</span>
                <span className="sg-switch">
                  <input
                    ref={toggleRef(q)}
                    type="checkbox"
                    role="switch"
                    aria-label={`Accept ${q}`}
                    checked
                    onChange={() => toggle(q, false)}
                  />
                </span>
              </li>
            );
          })}
        </ol>
        {accepted.length === 0 && (
          <p className="pe-q-empty">No quality is on. Switch one on below.</p>
        )}
        {off.length > 0 && (
          <>
            <p className="pe-q-rule" aria-hidden="true">
              <span>Off</span>
            </p>
            <ul className="pe-qlist" aria-label="Qualities that are off">
              {off.map((q) => (
                <li key={q} className="pe-q" data-value={q} data-off>
                  <span className="pe-handle-gap" aria-hidden="true" />
                  <span className="pe-q-name">{q}</span>
                  <span className="sg-switch">
                    <input
                      ref={toggleRef(q)}
                      type="checkbox"
                      role="switch"
                      aria-label={`Accept ${q}`}
                      checked={false}
                      onChange={() => toggle(q, true)}
                    />
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
      {error && (
        <p id={errId} className="sg-err">
          {error}
        </p>
      )}
    </fieldset>
  );
}
