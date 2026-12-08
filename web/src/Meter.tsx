import type { TitleSummary } from "./api/types";

export function Meter({ title }: { title: TitleSummary }) {
  const b = title.inLibrary ? title.badge : undefined;
  if (b?.state !== "downloading") return null;
  return (
    <span className="meter" data-state={b.state} aria-hidden="true">
      <i style={{ width: `${b.percent ?? 0}%` }} />
    </span>
  );
}

export function StateLine({ title }: { title: TitleSummary }) {
  const b = title.inLibrary ? title.badge : undefined;
  if (!b) return null;
  return (
    <span className={`state-line badge-${b.state}`}>
      <i aria-hidden="true" />
      {b.label}
    </span>
  );
}
