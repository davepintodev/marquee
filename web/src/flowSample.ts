import type { Download, HistoryEntry } from "./api/types";
import type { FlowInput } from "./flow";
import type { Forced } from "./look";

const GB = 1024 ** 3;

// Sample data for the dev look switcher, so a dry-run preview can show every state.
export function sampleFlow(
  base: FlowInput,
  forced: Forced,
  name: string,
): FlowInput {
  const now = Date.now();
  const at = (minutesAgo: number) =>
    new Date(now - minutesAgo * 60_000).toISOString();
  const release = `${name.replace(/[^A-Za-z0-9]+/g, ".")}.2160p.WEB-DL.DDP5.1.HDR.H.265-FLUX`;
  const entry = (
    kind: HistoryEntry["kind"],
    message: string,
  ): HistoryEntry => ({
    id: `sample-${kind}`,
    at: at(4),
    kind,
    titleId: "sample",
    titleName: name,
    message,
    retryable: false,
  });
  const download = (
    state: Download["state"],
    percent: number,
    rate = 0,
  ): Download => ({
    id: "sample",
    titleId: "sample",
    titleName: name,
    releaseName: release,
    state,
    percent,
    bytesDone: Math.round((14.2 * GB * percent) / 100),
    bytesTotal: Math.round(14.2 * GB),
    stalled: false,
    bytesPerSecond: rate,
  });
  const plain = { ...base, monitored: true, download: null, history: [] };
  switch (forced) {
    case "searching":
      return { ...plain, state: "searching", nextSearchAt: null };
    case "chosen":
      return {
        ...plain,
        state: "downloading",
        percent: 0,
        download: download("queued", 0),
      };
    case "caching":
      return {
        ...plain,
        state: "caching",
        percent: 42,
        download: download("caching", 42),
      };
    case "downloading":
      return {
        ...plain,
        state: "downloading",
        percent: 63,
        download: download("downloading", 63, 38 * 1024 ** 2),
      };
    case "done":
      return {
        ...plain,
        state: "downloaded",
        file: base.file ?? {
          name: `${name} [WEBDL-2160p].mkv`,
          sizeBytes: Math.round(14.2 * GB),
          release,
          quality: "WEB-DL",
          resolution: "2160p",
          tags: ["dd+", "hdr", "hevc"],
          importedAt: at(90),
        },
      };
    case "not_found":
      return {
        ...plain,
        state: "not_found",
        nextSearchAt: new Date(now + 6 * 3600_000).toISOString(),
        history: [
          entry(
            "searched",
            "Searched AIOStreams: 7 releases, none usable. Searching again in 6h.",
          ),
        ],
      };
    case "dry_run":
      return {
        ...plain,
        state: "wanted",
        nextSearchAt: new Date(now + 24 * 3600_000).toISOString(),
        history: [
          entry(
            "would_grab",
            `Would grab ${release} (dry-run, nothing was downloaded).`,
          ),
        ],
      };
  }
}
