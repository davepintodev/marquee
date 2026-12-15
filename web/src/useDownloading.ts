import { useEffect, useRef, useState } from "react";
import { moving } from "./activity";
import type { Api } from "./api/client";
import type { DownloadState } from "./api/types";
import { useLive } from "./useLive";

const BURST_MS = 500;
const QUEUED = new Set(["caching", "downloading", "stalled"]);

// count is how many downloads are under way, for the header; titles are the ones whose bytes are arriving
// right now, null while the first read is pending. A failed read keeps the last answer, or none if there is
// none: the library hides a grid it cannot yet filter.
export function useDownloading(api: Api, active: boolean) {
  const [count, setCount] = useState(0);
  const [titles, setTitles] = useState<ReadonlySet<string> | null>(null);
  const [stale, setStale] = useState(0);
  const states = useRef(new Map<string, DownloadState | "stalled">());
  const owners = useRef(new Set<string>());
  const timer = useRef<number>(undefined);
  // The stale round the queue was last read for: the header coming back reads it again only when an event
  // said it changed meanwhile.
  const readFor = useRef<number | null>(null);

  useEffect(() => {
    if (!active || readFor.current === stale) return;
    const ctl = new AbortController();
    api.downloads(ctl.signal).then(
      ({ downloads }) => {
        if (ctl.signal.aborted) return;
        readFor.current = stale;
        // A progress event never says "stalled", so the first one after a stall reads the queue again.
        states.current = new Map(
          downloads.map((d) => [d.id, d.stalled ? "stalled" : d.state]),
        );
        owners.current = new Set(downloads.map((d) => d.titleId));
        setCount(downloads.filter(moving).length);
        setTitles(
          new Set(
            downloads
              .filter((d) => d.state === "downloading" && !d.stalled)
              .map((d) => d.titleId),
          ),
        );
      },
      () => {
        if (!ctl.signal.aborted) setTitles((last) => last ?? new Set());
      },
    );
    return () => ctl.abort();
  }, [api, active, stale]);

  useLive(api, (e) => {
    if (
      e.type === "progress" &&
      states.current.get(e.data.downloadId) === e.data.state
    )
      return;
    // A title that has nothing queued and is not fetching has nothing to say about the queue.
    if (
      e.type === "title" &&
      !owners.current.has(e.data.titleId) &&
      !QUEUED.has(e.data.badge?.state ?? "")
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
    [],
  );

  return { count, titles };
}
