import { useCallback, useEffect, useState } from "react";
import type { Api } from "./api/client";
import type { Download, Title } from "./api/types";
import { useLive } from "./useLive";

const MOVING = new Set(["caching", "downloading", "stalled"]);

// Names the files that are in flight, so the queue is read again when one starts, stops or is replaced.
function movingKey(t: Title | null): string {
  if (!t?.inLibrary) return "";
  if (t.kind === "movie")
    return MOVING.has(t.badge?.state ?? "") ? `${t.id}:${t.badge?.state}` : "";
  return t.seasons
    .flatMap((s) => s.episodes)
    .filter((e) => MOVING.has(e.state))
    .map((e) => `${e.id}:${e.state}`)
    .join(",");
}

// The title's downloads: the queue is read once for the whole page, then progress events patch it. Only a
// missed stretch of the stream or a download it has not seen reads it again.
export function useQueue(api: Api, t: Title | null) {
  const titleId = t?.id;
  const key = movingKey(t);
  const [found, setFound] = useState<{ key: string; downloads: Download[] }>();
  const [reads, setReads] = useState(0);
  useEffect(() => {
    if (!key || !titleId) return;
    const ctl = new AbortController();
    api.downloads(ctl.signal).then(
      (q) =>
        !ctl.signal.aborted &&
        setFound({
          key,
          downloads: q.downloads.filter((d) => d.titleId === titleId),
        }),
      // A queue that cannot be read says nothing, so a stale pause is not kept.
      () => !ctl.signal.aborted && setFound(undefined),
    );
    return () => ctl.abort();
  }, [api, key, titleId, reads]);
  useLive(api, (e) => {
    if (
      e.type === "reconnected" ||
      e.type === "downloads" ||
      (e.type === "title" && e.data.titleId === titleId)
    )
      return setReads((n) => n + 1);
    if (
      e.type !== "progress" ||
      e.data.titleId !== titleId ||
      // A read still in flight must not be restarted by every event, or it never lands.
      found?.key !== key
    )
      return;
    const { downloadId, state, percent, bytesDone, bytesTotal } = e.data;
    const { bytesPerSecond } = e.data;
    if (!found.downloads.some((d) => d.id === downloadId)) {
      setFound(undefined);
      return setReads((n) => n + 1);
    }
    setFound({
      key,
      downloads: found.downloads.map((d) =>
        d.id === downloadId
          ? { ...d, state, percent, bytesDone, bytesTotal, bytesPerSecond }
          : d,
      ),
    });
  });
  const note = useCallback(
    (downloads: Download[]) => {
      setFound((was) =>
        was
          ? {
              key: was.key,
              downloads: downloads.filter((d) => d.titleId === titleId),
            }
          : was,
      );
    },
    [titleId],
  );
  const refresh = useCallback(() => setReads((n) => n + 1), []);
  const downloads = found?.key === key ? found.downloads : NONE;
  return { downloads, note, refresh };
}

const NONE: Download[] = [];

// A multi-episode file's download answers for every episode it covers.
export const downloadFor = (downloads: Download[], episode?: string) =>
  downloads.find(
    (d) =>
      episode === undefined ||
      d.episode === episode ||
      d.covers?.includes(episode),
  ) ?? null;
