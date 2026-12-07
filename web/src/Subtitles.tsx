import { useEffect, useState } from "react";
import type { Api } from "./api/client";
import type { SubtitleFile } from "./api/types";
import { Tip } from "./Tip";

// What subfit says about each of a title's files, by episode id; a movie's one file is under "". Subtitles are an extra: when subfit or the answer is not there, the page simply shows none.
export type SubtitleMap = ReadonlyMap<string, SubtitleFile>;

const none: SubtitleMap = new Map();

// `refresh` changes when the title's files may have changed, so a fresh import is asked about again; null while the title is not in the library, which has no files to ask about.
export function useSubtitles(
  api: Api,
  id: string,
  refresh: string | null,
): SubtitleMap {
  const [state, setState] = useState<{ id: string; files: SubtitleMap }>({
    id,
    files: none,
  });
  useEffect(() => {
    if (refresh === null) return;
    const ctl = new AbortController();
    api.subtitles(id, ctl.signal).then(
      (d) =>
        !ctl.signal.aborted &&
        setState({
          id,
          files: new Map(d.files.map((f) => [f.episode ?? "", f])),
        }),
      () =>
        !ctl.signal.aborted &&
        setState((s) => (s.id === id ? s : { id, files: none })),
    );
    return () => ctl.abort();
  }, [api, id, refresh]);
  return state.id === id ? state.files : none;
}

const WORD = {
  synced: "Synced",
  flagged: "Flagged",
  skipped: "Skipped",
  pending: "Pending",
} as const;

export const subtitleLabel = (f: SubtitleFile) => WORD[f.state];
export const subtitleWord = (f: SubtitleFile) => subtitleLabel(f).toLowerCase();

// The tip shows subfit's reason; the reason is also in words where a tap or a screen reader can reach it (see SubtitleNote).
export function SubBadge({ file }: { file: SubtitleFile }) {
  return (
    <Tip text={file.reason || undefined} detail glyph>
      <span className="sub" data-sub={file.state}>
        <span className="sub-k">Subs</span>
        {WORD[file.state]}
      </span>
    </Tip>
  );
}

export function SubtitleNote({ file }: { file: SubtitleFile }) {
  if (!file.reason) return null;
  return (
    <p className="sub-why" data-sub={file.state}>
      Subtitles {subtitleWord(file)}: {file.reason}
    </p>
  );
}
