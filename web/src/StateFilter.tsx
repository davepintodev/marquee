import { Dot, type Shape } from "./Dot";
import { IconCheck, IconFilter } from "./icons";
import { Pick } from "./Pick";
import { STATES, STATE_WORD, type State } from "./states";

// The posters' badges without their disc. Downloaded posters wear none, so it is a tick in the text's colour.
const SHAPE: Record<Exclude<State, "downloaded">, Shape> = {
  downloading: "fill",
  wanted: "ring",
  attention: "alert",
  missing: "dashed",
};

function Glyph({ state }: { state: State }) {
  return (
    <span className="state-glyph" data-state={state} aria-hidden="true">
      {state === "downloaded" ? (
        <IconCheck />
      ) : (
        <Dot
          shape={SHAPE[state]}
          percent={state === "downloading" ? 65 : undefined}
        />
      )}
    </span>
  );
}

interface Props {
  value: State | null;
  total: number;
  counts: Record<State, number>;
  onChange: (state: State | null) => void;
}

export function StateFilter({ value, total, counts, onChange }: Props) {
  const word = value ? STATE_WORD[value] : "All";
  const count = value ? counts[value] : total;
  const countOf = (v: string) => (v ? counts[v as State] : total);
  return (
    <Pick
      label="State"
      name={`State: ${word}, ${count}`}
      none="All"
      className="fchip state-pick"
      tip={value ? word : "Filter by state"}
      value={value ?? ""}
      options={STATES.map((s) => ({ value: s, label: STATE_WORD[s] }))}
      onChange={(v) => onChange((v || null) as State | null)}
      face={
        <>
          {value ? <Glyph state={value} /> : <IconFilter />}
          {value && <span aria-hidden="true">{count}</span>}
          <span className="sr">
            {word}, {count}
          </span>
        </>
      }
      rowName={(o) => `${o.label}, ${countOf(o.value)}`}
      row={(o) => {
        const state = o.value as State | "";
        return (
          <span className="state-row">
            {state ? <Glyph state={state} /> : <IconFilter />}
            <span>{o.label}</span>
            <span className="state-count">{countOf(o.value)}</span>
          </span>
        );
      }}
    />
  );
}
