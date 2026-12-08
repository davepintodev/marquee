import { useEffect, useRef } from "react";
import { guardLeaving } from "./route";

// While active, browser Back (or a typed address) closes this layer instead of leaving the page.
export function useHoldBack(active: boolean, close: () => void) {
  const latest = useRef(close);
  useEffect(() => {
    latest.current = close;
  });
  useEffect(() => {
    if (!active) return;
    const guard = () => {
      latest.current();
      return true;
    };
    guardLeaving(guard);
    return () => guardLeaving(null);
  }, [active]);
}
