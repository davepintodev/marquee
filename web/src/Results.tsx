import type { Api } from "./api/client";
import type { TitleSummary } from "./api/types";
import { Cell } from "./Cell";
import { useViewport } from "./useViewport";
import { Say, Sk } from "./Skeleton";

const PANEL_MAX = 1400;
const PANEL_PAD = 20;

// The panel is narrower than the page, so its columns follow its own width (see .search-panel in search.css).
export function panelCols(viewport: number) {
  const inner = Math.min(viewport - 32, PANEL_MAX) - 2 * PANEL_PAD;
  return Math.max(2, Math.floor((inner + 16) / (200 + 16)));
}

interface Props {
  api: Api;
  results: TitleSummary[];
  onSelect?: (title: TitleSummary) => void;
}

export const countOf = (n: number) => (n === 1 ? "1 result" : `${n} results`);

export function Results({ api, results, onSelect }: Props) {
  const { width } = useViewport();
  const cols = panelCols(width);
  return (
    <div className="found">
      <p className="found-count">{countOf(results.length)}</p>
      <ul
        className="grid"
        aria-label="Results"
        style={{ ["--cols" as string]: cols }}
      >
        {results.map((t) => (
          <li key={t.id}>
            <Cell api={api} title={t} markOwned onSelect={onSelect} />
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ResultsSkeleton() {
  const { width } = useViewport();
  const cols = panelCols(width);
  return (
    <div className="found" aria-busy="true">
      <Say>Searching</Say>
      <div className="found-count">
        <Sk shape="line" width={84} />
      </div>
      <ul
        className="grid"
        aria-hidden="true"
        style={{ ["--cols" as string]: cols }}
      >
        {Array.from({ length: cols * 2 }, (_, i) => (
          <li key={i} className="sk sk-poster" />
        ))}
      </ul>
    </div>
  );
}
