import type { ReactNode } from "react";
import { Tip } from "./Tip";

interface Props {
  word: string;
  // Absent where there is nothing to count, as in Explore.
  count?: number;
  pressed: boolean;
  onToggle: (on: boolean) => void;
  children: ReactNode;
}

export function FilterChip({
  word,
  count,
  pressed,
  onToggle,
  children,
}: Props) {
  return (
    <Tip text={word}>
      <button
        type="button"
        className="fchip"
        aria-label={count === undefined ? word : `${word}, ${count}`}
        aria-pressed={pressed}
        onClick={() => onToggle(!pressed)}
      >
        {children}
        {count !== undefined && <span aria-hidden="true">{count}</span>}
      </button>
    </Tip>
  );
}
