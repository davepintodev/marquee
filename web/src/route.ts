import { useEffect, useRef, useState } from "react";
import { morphRoute } from "./morph";
import { parseFilters, searchOf, type DiscoverFilters } from "./discover";

export type Route =
  | { name: "wall" }
  | { name: "grid" }
  | { name: "explore"; discover?: DiscoverFilters }
  | { name: "activity" }
  | { name: "health" }
  | { name: "settings"; profile?: ProfileTarget }
  | { name: "title"; id: string }
  | { name: "person"; id: number };

export type ProfileTarget = { kind: "new" } | { kind: "edit"; name: string };

export function parseRoute(hash: string): Route {
  if (hash === "#/grid") return { name: "grid" };
  if (hash === "#/explore") return { name: "explore" };
  const d = /^#\/explore\/discover(?:\?(.*))?$/.exec(hash);
  if (d) return { name: "explore", discover: parseFilters(d[1] ?? "") };
  if (hash === "#/activity") return { name: "activity" };
  if (hash === "#/health") return { name: "health" };
  if (hash === "#/settings") return { name: "settings" };
  if (hash === "#/settings/new-profile")
    return { name: "settings", profile: { kind: "new" } };
  const p = /^#\/settings\/profile\/([^/]+)$/.exec(hash);
  if (p) {
    try {
      return {
        name: "settings",
        profile: { kind: "edit", name: decodeURIComponent(p[1]) },
      };
    } catch {
      return { name: "settings" };
    }
  }
  const m = /^#\/title\/((?:movie|series)-\d+)$/.exec(hash);
  if (m) return { name: "title", id: m[1] };
  const person = /^#\/person\/([1-9]\d{0,9})$/.exec(hash);
  if (person) return { name: "person", id: Number(person[1]) };
  return { name: "wall" };
}

export function hrefOf(r: Route) {
  switch (r.name) {
    case "grid":
      return "#/grid";
    case "explore": {
      if (!r.discover) return "#/explore";
      const q = searchOf(r.discover);
      return q ? `#/explore/discover?${q}` : "#/explore/discover";
    }
    case "activity":
      return "#/activity";
    case "health":
      return "#/health";
    case "settings":
      if (!r.profile) return "#/settings";
      return r.profile.kind === "new"
        ? "#/settings/new-profile"
        : `#/settings/profile/${encodeURIComponent(r.profile.name)}`;
    case "title":
      return `#/title/${r.id}`;
    case "person":
      return `#/person/${r.id}`;
    case "wall":
      return "#/";
  }
}

let leaveGuard: ((next: Route) => boolean) | null = null;

// While set, a history step to another address is undone when the guard answers true (it is holding the screen to ask first).
export function guardLeaving(guard: ((next: Route) => boolean) | null) {
  leaveGuard = guard;
}

export function useRoute() {
  const [route, setRoute] = useState(() => parseRoute(window.location.hash));
  const shown = useRef(route);
  const shownState = useRef<unknown>(window.history.state);
  useEffect(() => {
    const on = () => {
      const next = parseRoute(window.location.hash);
      const prev = shown.current;
      if (hrefOf(next) !== hrefOf(prev) && leaveGuard?.(next)) {
        // A typed address leaves no forward entry to step to, so the held screen is put back as a new one; the events still queued then find the route unchanged.
        // A profile page put back over a typed address drops its "profile" marker, or leaveProfile would step back onto that address.
        if (
          prev.name === "settings" &&
          prev.profile &&
          (next.name !== "settings" || next.profile)
        ) {
          shownState.current = null;
        }
        window.history.pushState(shownState.current, "", hrefOf(prev));
        return;
      }
      shown.current = next;
      shownState.current = window.history.state;
      morphRoute(prev, next, () => setRoute(next));
    };
    window.addEventListener("hashchange", on);
    window.addEventListener("popstate", on);
    return () => {
      window.removeEventListener("hashchange", on);
      window.removeEventListener("popstate", on);
    };
  }, []);
  return route;
}

function goTo(r: Route) {
  window.location.hash = hrefOf(r);
}

// Screens the app opened itself carry a marker in the history entry, so leaving them is the
// browser's own back and the back button and Esc agree on where they lead.
export function pushTo(
  r: Route,
  marker: "grid" | "page" | "profile",
  extra?: { sequence: string },
) {
  window.history.pushState(
    { ...extra, marquee: marker, from: parseRoute(window.location.hash).name },
    "",
    hrefOf(r),
  );
  window.dispatchEvent(new PopStateEvent("popstate"));
}

// The wall is the first screen, so reaching it from anywhere is a step forward in history, not a Back through the screens in between.
export function goHome() {
  window.history.pushState(null, "", hrefOf({ name: "wall" }));
  window.dispatchEvent(new PopStateEvent("popstate"));
}

// Where Back on a title screen goes: "library" is the grid, except that Explore, a screen of its own, and a person's filmography get their poster back; "origin" is whichever screen opened the title.
export const BACK_FROM_TITLE: "library" | "origin" = "library";

export function leaveTitle() {
  const state = window.history.state as {
    marquee?: string;
    from?: string;
  } | null;
  if (state?.marquee !== "page") return goTo({ name: "grid" });
  if (
    BACK_FROM_TITLE === "origin" ||
    state.from === "grid" ||
    state.from === "explore" ||
    state.from === "person"
  )
    return window.history.back();
  // Opened from the wall: the grid takes the title's place above the wall's entry, so the browser's back still reaches the wall.
  window.history.replaceState(
    { marquee: "grid" },
    "",
    hrefOf({ name: "grid" }),
  );
  window.dispatchEvent(new PopStateEvent("popstate"));
}

export function leaveTo(r: Route, marker: "grid" | "page") {
  if ((window.history.state as { marquee?: string } | null)?.marquee === marker)
    window.history.back();
  else goTo(r);
}

// The Library half of the switch. Only an Explore opened from the grid has the grid under it: one entered from
// the front wall or by its address would step back to somewhere else, so the grid takes its place instead.
export function leaveExplore() {
  if ((window.history.state as { from?: string } | null)?.from === "grid")
    window.history.back();
  else replaceWith({ name: "grid" });
}

// A profile page opened from the list steps back to it, so Back and the breadcrumb agree; one reached by its address replaces itself with the list.
export function leaveProfile() {
  if (
    (window.history.state as { marquee?: string } | null)?.marquee === "profile"
  )
    window.history.back();
  else replaceWith({ name: "settings" });
}

export function replaceWith(r: Route) {
  window.history.replaceState(window.history.state, "", hrefOf(r));
  window.dispatchEvent(new PopStateEvent("popstate"));
}
