import { useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { IconClose } from "./icons";
import { useEscape } from "./useEscape";
import { Tip } from "./Tip";

const embedUrl = (key: string) =>
  `https://www.youtube-nocookie.com/embed/${encodeURIComponent(key)}?autoplay=1&rel=0`;

// Nothing is requested from YouTube until the modal opens.
function Player({
  title,
  videoKey,
  onLoad,
}: {
  title: string;
  videoKey: string;
  onLoad: () => void;
}) {
  return (
    <iframe
      title={`Trailer: ${title}`}
      src={embedUrl(videoKey)}
      onLoad={onLoad}
      allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
      allowFullScreen
      referrerPolicy="strict-origin-when-cross-origin"
    />
  );
}

// Over the page, which is inert meanwhile so focus stays in the modal; Esc closes the modal and goes no further.
export function TrailerModal({
  title,
  videoKey,
  page,
  opener,
  onClose,
}: {
  title: string;
  videoKey: string;
  page: React.RefObject<HTMLElement | null>;
  opener: React.RefObject<HTMLElement | null>;
  onClose: () => void;
}) {
  const close = useRef<HTMLButtonElement>(null);
  const hint = useId();
  useEscape(true, onClose);
  useEffect(() => {
    const el = page.current;
    const back = opener.current;
    el?.setAttribute("inert", "");
    close.current?.focus();
    return () => {
      el?.removeAttribute("inert");
      // An inert page cannot take focus, so it goes back only once the page is live again.
      back?.focus({ preventScroll: true });
    };
  }, [page, opener]);
  return createPortal(
    <div
      className="ts-modal"
      role="dialog"
      aria-modal="true"
      aria-label={`Trailer: ${title}`}
      aria-describedby={hint}
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="ts-modal-box">
        <p id={hint} className="sr">
          Esc does not reach the video while it has focus. Close always works.
        </p>
        <Tip text="Close trailer">
          <button
            ref={close}
            type="button"
            className="ib ts-modal-close"
            aria-label="Close trailer"
            onClick={onClose}
          >
            <IconClose />
          </button>
        </Tip>
        <div className="ts-modal-frame">
          <Player
            title={title}
            videoKey={videoKey}
            onLoad={() => close.current?.focus({ preventScroll: true })}
          />
        </div>
      </div>
    </div>,
    document.body,
  );
}
