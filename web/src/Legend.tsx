import { LEGEND } from "./legend";
import { Tip } from "./Tip";

export function Legend({ torbox }: { torbox: boolean }) {
  const entries = LEGEND.filter((e) => !e.torbox || torbox);
  return (
    <div className="legend" role="group" aria-label="What the bar colours mean">
      {entries.map((e) => (
        <Tip key={e.swatch} text={e.says} lead={e.name} detail glyph>
          <button type="button" className="legend-btn" aria-label={e.name}>
            <span className="swatch" data-state={e.swatch} aria-hidden="true">
              <i />
            </span>
          </button>
        </Tip>
      ))}
    </div>
  );
}
