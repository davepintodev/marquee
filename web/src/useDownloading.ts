import { useEffect, useRef, useState } from "react";
import { moving } from "./activity";
import type { Api } from "./api/client";
import type { DownloadState } from "./api/types";
import { useLive } from "./useLive";

const BURST_MS = 500;

// count is how many downloads are under way, for the header; titles are the ones whose bytes are arriving
// right now, null until the first answer. A failed read keeps the last answer.
export function useDownloading(api: Api, active: boolean) {
  const [count, setCount] = useState(0);
  const [titles, setTitles] = useState<ReadonlySet<string> | null>(null);
  const [stale, setStale] = useState(0);
  const states = useRef(new Map<string, DownloadState>());
  const timer = useRef<number>(undefined);

  useEffect(() => {
    if (!active) return;
    const ctl = new AbortController();
    api.downloads(ctl.signal).then(
      ({ downloads }) => {
        if (ctl.signal.aborted) return;
        states.current = new Map(downloads.map((d) => [d.id, d.state]));
        setCount(downloads.filter(moving).length);
        setTitles(
          new Set(
            downloads
              .filter((d) => d.state === "downloading" && !d.stalled)
              .map((d) => d.titleId),
          ),
        );
      },
      () => {},
    );
    return () => ctl.abort();
  }, [api, active, stale]);

  useLive(api, (e) => {
    // The queue is read afresh when the header comes back.
    if (!active) return;
    if (
      e.type === "progress" &&
      states.current.get(e.data.downloadId) === e.data.state
    )
      return;
    // Not pushed back by later events, so a steady stream of them cannot starve the read.
    timer.current ??= window.setTimeout(() => {
      timer.current = undefined;
      setStale((n) => n + 1);
    }, BURST_MS);
  });
  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
      timer.current = undefined;
    },
    [active],
  );

  return { count, titles };
}
