import type { ButtonHTMLAttributes, ReactNode } from "react";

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
export const IconFlip = () => (
  <svg {...base}>
    <rect x="8.5" y="3" width="7" height="13" rx="1.5" />
    <path d="M6 10.2C3.6 10.9 2 12 2 13.2c0 2.1 4.5 3.8 10 3.8s10-1.7 10-3.8c0-1.2-1.6-2.3-4-3" />
    <path d="M10.5 14.8l2 2.2-2 2.2" />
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
    <button
      type="button"
      className={`ib${quiet ? " quiet" : ""} ${className}`}
      aria-label={name ?? label}
      title={label}
      aria-pressed={pressed}
      {...rest}
    >
      {children}
    </button>
  );
}
export const IconLock = () => (
  <svg {...base}>
    <rect x="5" y="11" width="14" height="9" rx="2" />
    <path d="M8 11V8a4 4 0 0 1 8 0v3" />
  </svg>
);
