import { useCallback, useState } from "react";

export type Kind = (typeof KINDS)[number];
export const KINDS = ["movie", "series"] as const;

// A choice that lasts as long as the tab does, so a reload keeps it.
export function useStored<T extends string>(
  key: string,
  allowed: readonly T[],
) {
  const [value, setValue] = useState<T | null>(() => {
    try {
      const got = sessionStorage.getItem(key);
      return allowed.find((a) => a === got) ?? null;
    } catch {
      return null;
    }
  });
  const set = useCallback(
    (next: T | null) => {
      setValue(next);
      try {
        if (next === null) sessionStorage.removeItem(key);
        else sessionStorage.setItem(key, next);
      } catch {
        // Storage can be blocked; the choice then lasts until a reload.
      }
    },
    [key],
  );
  return [value, set] as const;
}
