import { useEffect } from "react";

export const pageTitle = (name?: string) =>
  name ? `${name} · marquee` : "marquee";

export function usePageTitle(name?: string) {
  useEffect(() => {
    document.title = pageTitle(name);
  }, [name]);
}
