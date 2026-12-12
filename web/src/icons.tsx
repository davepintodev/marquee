import type { ComponentPropsWithRef, ReactNode } from "react";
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

/*! @license
 * IconDownloads, IconHealth, IconSettings, IconFilm, IconTv, IconShelves,
 * IconDiscover, IconFilter and IconCaptions are Lucide's arrow-down-to-line, heart-pulse, settings, film,
 * tv, gallery-horizontal, sliders-horizontal, list-filter and captions.
 *
 * ISC License
 *
 * Copyright (c) 2026 Lucide Icons and Contributors
 *
 * Permission to use, copy, modify, and/or distribute this software for any
 * purpose with or without fee is hereby granted, provided that the above
 * copyright notice and this permission notice appear in all copies.
 *
 * THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
 * WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
 * MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
 * ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
 * WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
 * ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
 * OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
 */
export const IconDownloads = () => (
  <svg {...base}>
    <path d="M12 17V3" />
    <path d="m6 11 6 6 6-6" />
    <path d="M19 21H5" />
  </svg>
);
export const IconHealth = () => (
  <svg {...base}>
    <path d="M2 9.5a5.5 5.5 0 0 1 9.591-3.676.56.56 0 0 0 .818 0A5.49 5.49 0 0 1 22 9.5c0 2.29-1.5 4-3 5.5l-5.492 5.313a2 2 0 0 1-3 .019L5 15c-1.5-1.5-3-3.2-3-5.5" />
    <path d="M3.22 13H9.5l.5-1 2 4.5 2-7 1.5 3.5h5.27" />
  </svg>
);
export const IconSettings = () => (
  <svg {...base}>
    <path d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915" />
    <circle cx="12" cy="12" r="3" />
  </svg>
);
export const IconFilm = () => (
  <svg {...base}>
    <rect width="18" height="18" x="3" y="3" rx="2" />
    <path d="M7 3v18M3 7.5h4M3 12h18M3 16.5h4M17 3v18M17 7.5h4M17 16.5h4" />
  </svg>
);
export const IconTv = () => (
  <svg {...base}>
    <path d="m17 2-5 5-5-5" />
    <rect width="20" height="15" x="2" y="7" rx="2" />
  </svg>
);
export const IconShelves = () => (
  <svg {...base}>
    <path d="M2 3v18M22 3v18" />
    <rect width="12" height="18" x="6" y="3" rx="2" />
  </svg>
);
export const IconDiscover = () => (
  <svg {...base}>
    <path d="M10 5H3M12 19H3M14 3v4M16 17v4M21 12h-9M21 19h-5M21 5h-7M8 10v4M8 12H3" />
  </svg>
);
export const IconFilter = () => (
  <svg {...base}>
    <path d="M2 5h20M6 12h12M9 19h6" />
  </svg>
);
export const IconDisc = () => (
  <svg {...base}>
    <circle cx="12" cy="12" r="9" />
    <circle cx="12" cy="12" r="2.5" />
  </svg>
);
export const IconGlobe = () => (
  <svg {...base}>
    <circle cx="12" cy="12" r="9" />
    <path d="M3 12h18M12 3c-5 5-5 13 0 18M12 3c5 5 5 13 0 18" />
  </svg>
);
export const IconCaptions = () => (
  <svg {...base}>
    <rect width="18" height="14" x="3" y="5" rx="2" />
    <path d="M7 15h4M15 15h2M7 11h2M13 11h4" />
  </svg>
);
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
export const IconRetry = () => (
  <svg {...base}>
    <path d="M20 12a8 8 0 1 1-8-8c2.3 0 4.4.9 6 2.4l2 2" />
    <path d="M20 3.5v5h-5" />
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
export const IconClapper = () => (
  <svg {...base}>
    <path d="M4 11h16v8a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z" />
    <path d="M4 11 3.4 8.1a1 1 0 0 1 .8-1.2l13.7-2.8a1 1 0 0 1 1.2.8l.5 2.3z" />
    <path d="m8.2 6.1 3 3.8M13.4 5 16.4 8.8" />
  </svg>
);
export const IconFileX = () => (
  <svg {...base}>
    <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
    <path d="M14 3v5h5M10 12.5l4 4M14 12.5l-4 4" />
  </svg>
);
export const IconPlay = () => (
  <svg {...base}>
    <path d="M7 5l11 7-11 7z" />
  </svg>
);
export const IconFile = () => (
  <svg {...base}>
    <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
    <path d="M14 3v5h5M9 12h6M9 16h4" />
  </svg>
);
export const IconEdit = () => (
  <svg {...base}>
    <path d="M4 20l4-1L20 7l-3-3L5 16zM14 7l3 3" />
  </svg>
);
export const IconUndo = () => (
  <svg {...base}>
    <path d="M9 5l-5 5 5 5M4 10h10a6 6 0 0 1 6 6v2" />
  </svg>
);
export const IconPause = () => (
  <svg {...base}>
    <path d="M9 6v12M15 6v12" />
  </svg>
);
export const IconSwap = () => (
  <svg {...base}>
    <path d="M4 8h14l-3.5-3.5M20 16H6l3.5 3.5" />
  </svg>
);
export const IconGrip = () => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <circle cx="9" cy="6" r="1.4" />
    <circle cx="15" cy="6" r="1.4" />
    <circle cx="9" cy="12" r="1.4" />
    <circle cx="15" cy="12" r="1.4" />
    <circle cx="9" cy="18" r="1.4" />
    <circle cx="15" cy="18" r="1.4" />
  </svg>
);
export const IconPlus = () => (
  <svg {...base}>
    <path d="M5 12h14M12 5v14" />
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

export const IconAlert = () => (
  <svg {...base} strokeWidth={4.8}>
    <path d="M12 3.9v8" />
    <circle cx="12" cy="19.9" r="2.4" fill="currentColor" stroke="none" />
  </svg>
);

export const IconCloud = () => (
  <svg {...base}>
    <path d="M7 18a4 4 0 0 1-.6-7.96A5.5 5.5 0 0 1 17 9.5a4.25 4.25 0 0 1 0 8.5Z" />
  </svg>
);

interface IbProps extends Omit<
  ComponentPropsWithRef<"button">,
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
