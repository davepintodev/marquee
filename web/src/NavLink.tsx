import type { MouseEvent, ReactNode } from "react";
import { Tip } from "./Tip";

export function NavLink({
  page,
  name,
  detail,
  current,
  onOpen,
  children,
}: {
  page: "activity" | "health" | "settings";
  name: string;
  detail?: string;
  current: boolean;
  onOpen: (e: MouseEvent) => void;
  children: ReactNode;
}) {
  return (
    <Tip
      lead={detail && name}
      text={detail ?? name}
      detail={detail !== undefined}
    >
      <a
        className="nav-link"
        href={`#/${page}`}
        aria-label={name}
        aria-current={current ? "page" : undefined}
        onClick={onOpen}
      >
        {children}
      </a>
    </Tip>
  );
}
