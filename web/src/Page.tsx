import { useEffect, useId, useRef, type ReactNode } from "react";
import { usePageTitle } from "./pageTitle";

interface Props {
  heading: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  className?: string;
  crumb?: ReactNode;
  tabName?: string;
}

export function Page({
  heading,
  onClose,
  children,
  wide,
  className,
  crumb,
  tabName = heading,
}: Props) {
  const id = useId();
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus({ preventScroll: true }), []);
  usePageTitle(tabName);
  const h1 = (
    <h1
      ref={title}
      id={id}
      className="page-title"
      tabIndex={-1}
      data-landing=""
    >
      {heading}
    </h1>
  );
  return (
    <div className="page-layer">
      <main
        className={["page", wide && "page-wide", className]
          .filter(Boolean)
          .join(" ")}
        aria-labelledby={id}
      >
        <button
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
            {h1}
            {crumb}
          </div>
        ) : (
          h1
        )}
        {children}
      </main>
    </div>
  );
}
