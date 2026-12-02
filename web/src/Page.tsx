import { useEffect, useId, useRef, type ReactNode } from "react";

interface Props {
  heading: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  className?: string;
  crumb?: ReactNode;
}

export function Page({
  heading,
  onClose,
  children,
  wide,
  className,
  crumb,
}: Props) {
  const id = useId();
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => close.current?.focus(), []);
  return (
    <div className="page-layer">
      <main
        className={["page", wide && "page-wide", className]
          .filter(Boolean)
          .join(" ")}
        aria-labelledby={id}
      >
        <button
          ref={close}
          type="button"
          className="popup-close"
          aria-label="Close"
          onClick={onClose}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
        {crumb ? (
          <div className="page-head">
            <h1 id={id} className="page-title">
              {heading}
            </h1>
            {crumb}
          </div>
        ) : (
          <h1 id={id} className="page-title">
            {heading}
          </h1>
        )}
        {children}
      </main>
    </div>
  );
}
