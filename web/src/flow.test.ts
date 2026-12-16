import { expect, test } from "vitest";
import type { Download, HistoryEntry, Title } from "./api/types";
import { flowOf, historyOf, wouldGrabName, type FlowInput } from "./flow";

const entry = (
  kind: HistoryEntry["kind"],
  message: string,
  at: string,
): HistoryEntry => ({
  id: `${kind}-${at}`,
  at,
  kind,
  titleId: "movie-1",
  titleName: "Dune",
  message,
  retryable: false,
});

const dl = (state: Download["state"]): Download => ({
  id: "d1",
  titleId: "movie-1",
  titleName: "Dune",
  releaseName: "Dune.2021.1080p.BluRay",
  state,
  percent: 40,
  bytesDone: 4,
  bytesTotal: 10,
  stalled: false,
  bytesPerSecond: 0,
});

const base: FlowInput = { state: "wanted", monitored: true, history: [] };
const at = (state: FlowInput["state"], more: Partial<FlowInput> = {}) =>
  flowOf({ ...base, state, ...more });
const statuses = (f: ReturnType<typeof flowOf>) =>
  f.steps.map((s) => s.status).join(" ");

test.each<[string, ReturnType<typeof flowOf>, string, string]>([
  ["waiting", at("wanted"), "waiting", "now todo todo todo"],
  ["searching", at("searching"), "searching", "live todo todo todo"],
  ["nothing found", at("not_found"), "not_found", "failed todo todo todo"],
  [
    "chosen, queued",
    at("downloading", { download: dl("queued") }),
    "queued",
    "done now todo todo",
  ],
  ["caching", at("caching"), "caching", "done done live todo"],
  ["downloading", at("downloading"), "downloading", "done done live todo"],
  [
    "checking the file",
    at("downloading", { download: dl("verifying") }),
    "checking",
    "done done done live",
  ],
  ["stalled", at("stalled"), "stalled", "done done failed todo"],
  ["done", at("downloaded"), "done", "done done done done"],
  [
    "not monitored",
    at("wanted", { monitored: false }),
    "unmonitored",
    "todo todo todo todo",
  ],
  [
    "dry run",
    at("wanted", {
      history: [
        entry("searched", "Searched AIOStreams.", "2026-11-18T10:00:00Z"),
        entry(
          "would_grab",
          "Would grab Dune.2021.2160p.WEB-DL (dry-run, nothing was downloaded).",
          "2026-11-18T11:00:00Z",
        ),
      ],
    }),
    "dry_run",
    "done done skipped todo",
  ],
])("%s", (_name, flow, phase, steps) => {
  expect(flow.phase).toBe(phase);
  expect(statuses(flow)).toBe(steps);
});

test("a search after the dry-run decision is the newer word", () => {
  const f = at("not_found", {
    history: [
      entry("would_grab", "Would grab X", "2026-11-18T10:00:00Z"),
      entry("searched", "Nothing usable.", "2026-11-18T11:00:00Z"),
    ],
  });
  expect(f.phase).toBe("not_found");
  expect(f.last?.message).toBe("Nothing usable.");
});

test("the release name comes from the queue, the file, or the dry-run sentence", () => {
  expect(at("caching", { download: dl("caching") }).release).toBe(
    "Dune.2021.1080p.BluRay",
  );
  expect(
    at("downloaded", {
      file: { name: "Dune.mkv", sizeBytes: 1, release: "Dune.Release" },
    }).release,
  ).toBe("Dune.Release");
  expect(
    wouldGrabName(
      entry(
        "would_grab",
        "Would grab Camp.Snoopy.S01E01.1080p.WEB-DL (dry-run, nothing was downloaded).",
        "x",
      ),
    ),
  ).toBe("Camp.Snoopy.S01E01.1080p.WEB-DL");
  expect(
    wouldGrabName(
      entry(
        "would_grab",
        "Would grab season pack House.S04.1080p for 3 missing episodes",
        "x",
      ),
    ),
  ).toBe("House.S04.1080p");
  expect(
    wouldGrabName(
      entry(
        "would_grab",
        "Would download Camp.Snoopy.S01E01.1080p.WEB-DL. Dry run is on, so nothing was.",
        "x",
      ),
    ),
  ).toBe("Camp.Snoopy.S01E01.1080p.WEB-DL");
  expect(
    wouldGrabName(
      entry(
        "would_grab",
        "Would download season pack House.S04.1080p for 3 episodes. Dry run is on, so nothing was.",
        "x",
      ),
    ),
  ).toBe("House.S04.1080p");
});

test("historyOf gives an episode its own entries, the same list on every call for one answer", () => {
  const h = (id: string, episode?: string) =>
    ({ id, episode }) as unknown as HistoryEntry;
  const t = {
    history: [h("1", "s01e01"), h("2"), h("3", "s01e02"), h("4", "s01e01")],
  } as Title;
  expect(historyOf(t, "s01e01").map((e) => e.id)).toEqual(["1", "4"]);
  expect(historyOf(t, "s01e03")).toEqual([]);
  expect(historyOf({ ...t, badge: undefined }, "s01e01")).toBe(
    historyOf(t, "s01e01"),
  );
  expect(historyOf({} as Title, "s01e01")).toEqual([]);
});
