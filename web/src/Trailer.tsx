import { useEffect, useRef } from "react";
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

// Plays over the card's front, which is inert meanwhile; nothing is requested from YouTube until it opens. Esc closes it and goes no further.
export function TrailerScreen({
  title,
  videoKey,
  opener,
  onClose,
}: {
  title: string;
  videoKey: string;
  opener: React.RefObject<HTMLElement | null>;
  onClose: () => void;
}) {
  const close = useRef<HTMLButtonElement>(null);
  useEscape(true, onClose);
  useEffect(() => {
    const back = opener.current;
    close.current?.focus();
    // The front is inert until this unmounts, so focus can go back only after.
    return () => back?.focus({ preventScroll: true });
  }, [opener]);
  return (
    <div
      className="tc-screen"
      role="dialog"
      aria-label={`Trailer: ${title}`}
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <button
        ref={close}
        type="button"
        className="ib tc-screen-close"
        aria-label="Close trailer"
        title="Close trailer"
        onClick={onClose}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M7 7l10 10M17 7L7 17" />
        </svg>
      </button>
      <div className="tc-screen-frame">
        <Player title={title} videoKey={videoKey} />
      </div>
    </div>
  );
}
