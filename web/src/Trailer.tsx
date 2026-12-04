import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Api } from "./api/client";
import { Art } from "./Art";
import { IconPlay } from "./icons";
import { useEscape } from "./useEscape";

const embedUrl = (key: string) =>
  `https://www.youtube-nocookie.com/embed/${encodeURIComponent(key)}?autoplay=1&rel=0`;

function Player({ title, videoKey }: { title: string; videoKey: string }) {
  return (
    <iframe
      title={`Trailer: ${title}`}
      src={embedUrl(videoKey)}
      allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
      allowFullScreen
      referrerPolicy="strict-origin-when-cross-origin"
    />
  );
}

// Nothing is requested from YouTube until the poster is clicked.
export function TrailerEmbed({
  api,
  title,
  year,
  backdropPath,
  videoKey,
}: {
  api: Api;
  title: string;
  year: number;
  backdropPath: string;
  videoKey: string;
}) {
  const [playing, setPlaying] = useState(false);
  return (
    <section className="ts-sec" aria-labelledby="ts-trailer-h">
      <div className="ts-sec-head">
        <h2 id="ts-trailer-h">Trailer</h2>
      </div>
      <div className="ts-embed">
        {playing ? (
          <Player title={title} videoKey={videoKey} />
        ) : (
          <button
            type="button"
            className="ts-embed-play"
            aria-label={`Play trailer: ${title}`}
            onClick={() => setPlaying(true)}
          >
            <Art src={api.imageUrl(backdropPath)} title="" year={year} />
            <span className="ts-embed-icon" aria-hidden="true">
              <IconPlay />
            </span>
          </button>
        )}
      </div>
    </section>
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
  useEscape(true, onClose);
  useEffect(() => {
    const el = page.current;
    el?.setAttribute("inert", "");
    close.current?.focus();
    return () => {
      el?.removeAttribute("inert");
      // An inert page cannot take focus, so it goes back only once the page is live again.
      opener.current?.focus({ preventScroll: true });
    };
  }, [page, opener]);
  return createPortal(
    <div
      className="ts-modal"
      role="dialog"
      aria-modal="true"
      aria-label={`Trailer: ${title}`}
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="ts-modal-box">
        <button
          ref={close}
          type="button"
          className="ib ts-modal-close"
          aria-label="Close trailer"
          title="Close trailer"
          onClick={onClose}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M7 7l10 10M17 7L7 17" />
          </svg>
        </button>
        <div className="ts-modal-frame">
          <Player title={title} videoKey={videoKey} />
        </div>
      </div>
    </div>,
    document.body,
  );
}
