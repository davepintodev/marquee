import {
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import type { Title, TitleSummary } from "./api/types";
import type { Neighbours } from "./sequence";
import {
  IconBack,
  IconButton,
  IconChevron,
  IconForward,
  IconTrash,
} from "./icons";
import { useEscape } from "./useEscape";
import { useHoldBack } from "./useHoldBack";

// On a phone the overview is cut to a few lines; the button shows only while something is cut, and reads the rest out.
export function Overview({ text }: { text: string }) {
  const p = useRef<HTMLParagraphElement>(null);
  const [open, setOpen] = useState(false);
  const [cut, setCut] = useState(false);
  const id = useId();
  useLayoutEffect(() => {
    const el = p.current;
    if (!el) return;
    const measure = () => {
      if (!open) setCut(el.scrollHeight > el.clientHeight + 1);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [text, open]);
  return (
    <>
      <p ref={p} id={id} className="ts-overview" data-open={open || undefined}>
        {text}
      </p>
      {(cut || open) && (
        <button
          type="button"
          className="link-btn ts-more"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
        >
          {open ? "Less" : "More"}
        </button>
      )}
    </>
  );
}

export function BackBar({
  title,
  solid,
  onClose,
  neighbours = {},
  onStep,
}: {
  title?: string;
  solid: boolean;
  onClose: () => void;
  neighbours?: Neighbours;
  onStep?: (title: TitleSummary) => void;
}) {
  return (
    <header className="ts-bar" data-solid={solid}>
      <div className="ts-bar-in">
        <button type="button" className="ts-back" onClick={onClose}>
          <IconBack />
          Back
        </button>
        {title && (
          <span className="ts-bar-title" aria-hidden="true">
            {title}
          </span>
        )}
        {(neighbours.prev || neighbours.next) && (
          <div className="ts-steps">
            {neighbours.prev && (
              <IconButton
                label={`Previous title: ${neighbours.prev.title}`}
                quiet
                onClick={() => onStep?.(neighbours.prev!)}
              >
                <IconBack />
              </IconButton>
            )}
            {neighbours.next && (
              <IconButton
                label={`Next title: ${neighbours.next.title}`}
                quiet
                onClick={() => onStep?.(neighbours.next!)}
              >
                <IconForward />
              </IconButton>
            )}
          </div>
        )}
      </div>
    </header>
  );
}

// Over the page, which is inert meanwhile. Keep takes focus, so a stray Enter cannot remove anything; Esc, Keep it,
// a press outside and browser Back all close it without acting.
export function RemoveDialog({
  title,
  busy,
  page,
  opener,
  onRemove,
  onClose,
}: {
  title: Title;
  busy: boolean;
  page: RefObject<HTMLElement | null>;
  opener: RefObject<HTMLElement | null>;
  onRemove: (deleteFiles: boolean) => void;
  onClose: () => void;
}) {
  const [deleteFiles, setDeleteFiles] = useState(false);
  const keep = useRef<HTMLButtonElement>(null);
  const headId = useId();
  const subId = useId();
  useEscape(true, onClose);
  useHoldBack(true, onClose);
  useEffect(() => {
    const el = page.current;
    const back = opener.current;
    el?.setAttribute("inert", "");
    keep.current?.focus();
    return () => {
      el?.removeAttribute("inert");
      back?.focus({ preventScroll: true });
    };
  }, [page, opener]);

  return createPortal(
    <div
      className="ts-modal rm-modal"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        className="rm-box"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={headId}
        aria-describedby={subId}
      >
        <p id={headId} className="rm-title">
          Remove “{title.title}”?
        </p>
        <p id={subId} className="rm-sub">
          {deleteFiles
            ? "It is no longer searched for, and every file on disk is deleted, with the subtitles beside them. This cannot be undone."
            : "It is no longer searched for. The files on disk stay."}
        </p>
        <label className="rm-check">
          <input
            type="checkbox"
            checked={deleteFiles}
            onChange={(e) => setDeleteFiles(e.target.checked)}
          />
          Also delete files from disk
        </label>
        <div className="rm-act">
          <button ref={keep} type="button" className="rm-btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="rm-btn"
            data-danger="true"
            aria-label={`Remove “${title.title}”${deleteFiles ? " and delete its files" : ""}`}
            aria-disabled={busy}
            onClick={() => !busy && onRemove(deleteFiles)}
          >
            <IconTrash />
            Remove
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export function Collapse({
  label,
  summary,
  children,
}: {
  label: string;
  summary?: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className="ts-sec-head">
        <h2 className="collapse">
          <button
            type="button"
            className="fold-btn"
            aria-expanded={open}
            aria-controls="detail-collapse"
            onClick={() => setOpen(!open)}
          >
            {label}
            <IconChevron open={open} />
          </button>
        </h2>
      </div>
      <div id="detail-collapse" hidden={!open}>
        {summary && <div className="ts-hist-sum">{summary}</div>}
        {children}
      </div>
    </>
  );
}
