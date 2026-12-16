import type { Badge } from "./api/types";

export type LiveBadges = Record<string, Badge | null>;

// The wall's ring moves in steps of this many points, so a download's every tick does not re-render the
// wall and Explore; the title screen and Activity read exact percents from their own events.
export const RING_STEP = 5;

export function withBadge(
  live: LiveBadges,
  id: string,
  badge: Badge | null,
): LiveBadges {
  const was = live[id];
  if (was === badge) return live;
  if (
    was &&
    badge &&
    was.state === badge.state &&
    was.percent !== undefined &&
    badge.percent !== undefined &&
    Math.floor(was.percent / RING_STEP) ===
      Math.floor(badge.percent / RING_STEP)
  )
    return live;
  return { ...live, [id]: badge };
}

export function sameIds(a: ReadonlySet<string>, b: ReadonlySet<string>) {
  if (a.size !== b.size) return false;
  for (const id of a) if (!b.has(id)) return false;
  return true;
}
