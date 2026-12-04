import { type ReactNode, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { IconClose } from "./icons";
import { useEscape } from "./useEscape";

// A drawer over the page, which is inert meanwhile so focus stays inside; Esc closes it and goes no further.
export function TitleSheet({
  heading,
  sub,
  page,
  opener,
  onClose,
  children,
}: {
  heading: string;
  sub: string;
  page: React.RefObject<HTMLElement | null>;
  opener: React.RefObject<HTMLElement | null>;
  onClose: () => void;
  children: ReactNode;
}) {
  const close = useRef<HTMLButtonElement>(null);
  useEscape(true, onClose);
  useEffect(() => {
    const el = page.current;
    const back = opener.current;
    el?.setAttribute("inert", "");
    close.current?.focus({ preventScroll: true });
    return () => {
      el?.removeAttribute("inert");
      // An inert page cannot take focus, so it goes back only once the page is live again.
      back?.focus({ preventScroll: true });
    };
  }, [page, opener]);
  return createPortal(
    <div
      className="ts-sheet"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        className="ts-sheet-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ts-sheet-h"
      >
        <header className="ts-sheet-head">
          <div>
            <h2 id="ts-sheet-h">{heading}</h2>
            <p>{sub}</p>
          </div>
          <button
            ref={close}
            type="button"
            className="ib"
            aria-label={`Close ${heading.toLowerCase()}`}
            title={`Close ${heading.toLowerCase()}`}
            onClick={onClose}
          >
            <IconClose />
          </button>
        </header>
        <div className="ts-sheet-body">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
