import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Tip } from "./Tip";

const base = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
} as const;

export const IconSearch = () => (
  <svg {...base}>
    <circle cx="11" cy="11" r="6.5" />
    <path d="M20 20l-4.2-4.2" />
  </svg>
);
export const IconChevron = ({ open }: { open: boolean }) => (
  <svg
    className="fold-chev"
    data-open={open}
    viewBox="0 0 12 12"
    aria-hidden="true"
  >
    <path d="M3 4.5l3 3 3-3" />
  </svg>
);
export const IconTrash = () => (
  <svg {...base}>
    <path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12M10.5 11v5M13.5 11v5" />
  </svg>
);
export const IconBookmark = ({ on }: { on: boolean }) => (
  <svg {...base} fill={on ? "currentColor" : "none"}>
    <path d="M7 4h10a1 1 0 0 1 1 1v15l-6-4-6 4V5a1 1 0 0 1 1-1z" />
  </svg>
);
export const IconBack = () => (
  <svg {...base}>
    <path d="M15 5l-7 7 7 7" />
  </svg>
);
export const IconForward = () => (
  <svg {...base}>
    <path d="M9 5l7 7-7 7" />
  </svg>
);
export const IconPlay = () => (
  <svg {...base} fill="currentColor" strokeWidth={1.6}>
    <path d="M8 5.5v13l11-6.5z" />
  </svg>
);
export const IconRescan = () => (
  <svg {...base}>
    <path d="M19.5 12a7.5 7.5 0 0 1-13.1 5M4.5 12a7.5 7.5 0 0 1 13.1-5" />
    <path d="M17.8 3.5v3.7h-3.7M6.2 20.5v-3.7h3.7" />
  </svg>
);
export const IconNotInterested = () => (
  <svg {...base}>
    <circle cx="12" cy="12" r="8" />
    <path d="M6.4 6.4l11.2 11.2" />
  </svg>
);
export const IconMore = () => (
  <svg {...base} fill="currentColor" stroke="none">
    <circle cx="5.5" cy="12" r="1.7" />
    <circle cx="12" cy="12" r="1.7" />
    <circle cx="18.5" cy="12" r="1.7" />
  </svg>
);
export const IconList = () => (
  <svg {...base}>
    <path d="M9 7h10M9 12h10M9 17h10M5 7h.01M5 12h.01M5 17h.01" />
  </svg>
);
export const IconClose = () => (
  <svg {...base}>
    <path d="M7 7l10 10M17 7L7 17" />
  </svg>
);
export const IconCheck = () => (
  <svg {...base} strokeWidth={2.4}>
    <path d="M5 12.5l4.5 4.5L19 7.5" />
  </svg>
);

interface IbProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  "children" | "title"
> {
  label: string;
  name?: string;
  children: ReactNode;
  pressed?: boolean;
  quiet?: boolean;
}

export function IconButton({
  label,
  name,
  children,
  pressed,
  quiet,
  className = "",
  ...rest
}: IbProps) {
  return (
    <Tip text={label}>
      <button
        type="button"
        className={`ib${quiet ? " quiet" : ""} ${className}`}
        aria-label={name ?? label}
        aria-pressed={pressed}
        {...rest}
      >
        {children}
      </button>
    </Tip>
  );
}
export const IconLock = () => (
  <svg {...base}>
    <rect x="5" y="11" width="14" height="9" rx="2" />
    <path d="M8 11V8a4 4 0 0 1 8 0v3" />
  </svg>
);
