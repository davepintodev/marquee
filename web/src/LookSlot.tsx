import { lazy, Suspense } from "react";

// A look-preview tool, never shipped: Vite replaces the env check at build time, so a build
// without VITE_LOOK_SWITCHER=1 drops the switcher and its chunk.
const Switcher =
  import.meta.env.VITE_LOOK_SWITCHER === "1"
    ? lazy(() => import("./LookSwitcher"))
    : null;

export function LookSlot() {
  if (!Switcher) return null;
  return (
    <Suspense fallback={null}>
      <Switcher />
    </Suspense>
  );
}
