import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Tip } from "./Tip";
import { useEscape } from "./useEscape";
import "./discover.css";

export interface Option {
  value: string;
  label: string;
}

// The list hangs off the body: the strip scrolls sideways, so anything inside it would be clipped.
// Its left edge sits this far left of the trigger so the option text lines up with the trigger's text.
const INSET = 9;
const GAP = 12;

// none names the empty value; without it the list starts with an "Any" row set apart from the options.
export function Pick({
  label,
  name = label,
  none,
  value,
  options,
  onChange,
  className = "dv-pick",
  tip,
  face,
  row,
  rowName,
}: {
  label: string;
  // The closed control's accessible name, when it has to say more than the list's.
  name?: string;
  none?: string;
  value: string;
  options: Option[];
  onChange: (v: string) => void;
  className?: string;
  tip?: string;
  // What the closed control and each row show, when it is more than the words.
  face?: ReactNode;
  row?: (option: Option) => ReactNode;
  rowName?: (option: Option) => string;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const typed = useRef({ text: "", at: 0 });
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  // The keyboard's place in the list needs a mark of its own; the pointer's is under the pointer.
  const [keyed, setKeyed] = useState(false);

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
    // Back and Forward leave the screen without a press or a blur, and the list hangs off the body.
    const left = () => setOpen(false);
    document.addEventListener("pointerdown", away);
    window.addEventListener("popstate", left);
    window.addEventListener("hashchange", left);
    return () => {
      document.removeEventListener("pointerdown", away);
      window.removeEventListener("popstate", left);
      window.removeEventListener("hashchange", left);
    };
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
    setKeyed(true);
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
      <Tip text={open ? undefined : tip}>
        <button
          ref={trigger}
          type="button"
          role="combobox"
          className={className}
          data-set={value !== "" || undefined}
          aria-label={face ? name : `${all[chosen].label}, ${name}`}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={open ? `${id}-list` : undefined}
          aria-activedescendant={open ? `${id}-${active}` : undefined}
          onClick={() => {
            setKeyed(false);
            if (open) setOpen(false);
            else show();
          }}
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
          {face ?? all[chosen].label}
          <svg className="pick-chev" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M7 10l5 5 5-5" />
          </svg>
        </button>
      </Tip>
      {open &&
        createPortal(
          <ul
            ref={list}
            id={`${id}-list`}
            className="dv-menu"
            data-keys={keyed || undefined}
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
                aria-label={rowName?.(o)}
                aria-selected={i === chosen}
                data-active={i === active || undefined}
                onPointerMove={() => {
                  setKeyed(false);
                  if (i !== active) setActive(i);
                }}
                onClick={() => choose(i)}
              >
                {row ? row(o) : o.label}
                {i === chosen && (
                  <svg
                    className="pick-tick"
                    viewBox="0 0 24 24"
                    aria-hidden="true"
                  >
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
