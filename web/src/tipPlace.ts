const GAP = 6;
const EDGE = 8;

export function place(
  anchor: {
    left: number;
    top: number;
    width: number;
    bottom: number;
  },
  tip: { width: number; height: number },
  view: { width: number; height: number },
) {
  const above = anchor.top - GAP - tip.height;
  const below = anchor.bottom + GAP;
  const flip = above < EDGE && below + tip.height <= view.height - EDGE;
  const centred = anchor.left + anchor.width / 2 - tip.width / 2;
  return {
    left: Math.max(EDGE, Math.min(centred, view.width - tip.width - EDGE)),
    top: Math.max(EDGE, flip ? below : above),
    side: flip ? "bottom" : "top",
  };
}
