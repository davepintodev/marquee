import { useEffect, useRef, useState } from "react";
import type { Api } from "./api/client";
import type { Release, Releases, TitleSummary } from "./api/types";
import { IconChevron } from "./icons";
import { Marks, PickMark, releaseMarks, splitQuality } from "./Marks";
import { bytesOf } from "./words";
import "./release.css";
import { Notice } from "./Notice";
import { ReleasesSkeleton } from "./Skeleton";
import { EmptyState, ErrorState } from "./State";
import { useViewport } from "./useViewport";
import { failed } from "./failure";

type Load =
  | { status: "loading" }
  | { status: "ok"; data: Releases }
  | { status: "error"; message: string };

const NONE: Release[] = [];

const PICKABLE_DROPS = new Set([
  "blocklisted",
  "profile_rejected",
  "audio_language",
  "audio_language_unknown",
]);

const FIRST = 3;
const COLUMNS = ["Quality", "Release", "Source", "Cache", "Size", "Action"];
// Matches the breakpoint in release.css where the rows stack and the header row is no longer shown.
const STACKED_PX = 760;
const isAbort = (e: unknown) =>
  e instanceof DOMException && e.name === "AbortError";
const messageOf = (e: unknown) =>
  failed(e, "Couldn’t search for releases. Try again.");

interface Props {
  api: Api;
  titleId: string;
  titleName: string;
  episodeId?: string;
  what: string;
  hasFile?: boolean;
  // The release of the file on disk, whose row on the page already says whether it is the pick.
  onDisk?: string;
  onRanked?: (release: string) => void;
  // Waits for a click before asking AIOStreams, which rate-limits.
  manual?: boolean;
  onChanged: (title: TitleSummary) => void;
  onToast: (text: string) => void;
}

// A release name is one long word of dot-joined parts; a break opportunity after each dot wraps it between parts, not inside one.
const atDots = (name: string) =>
  name
    .split(/(?<=\.)/)
    .flatMap((part, i) => (i === 0 ? [part] : [<wbr key={i} />, part]));

export function ReleaseList({
  api,
  titleId,
  titleName,
  episodeId,
  what,
  hasFile,
  onDisk,
  onRanked,
  manual,
  onChanged,
  onToast,
}: Props) {
  const key = `${titleId}/${episodeId ?? ""}`;
  const [started, setStarted] = useState<string | null>(manual ? null : key);
  const [attempt, setAttempt] = useState(0);
  const [answer, setAnswer] = useState<{ key: string; load: Load } | null>(
    null,
  );
  // Both belong to one episode's list, so a new episode starts them over.
  const [pick, setPick] = useState<{
    key: string;
    res: string;
    error: string | null;
  }>({ key, res: "all", error: null });
  const res = pick.key === key ? pick.res : "all";
  const error = pick.key === key ? pick.error : null;
  const setRes = (v: string) => setPick({ key, res: v, error: null });
  const setError = (e: string | null) =>
    setPick((p) => ({ key, res: p.key === key ? p.res : "all", error: e }));
  const [busy, setBusy] = useState<string | null>(null);
  const [folds, setFolds] = useState({ more: false, dropped: false });
  const [queued, setQueued] = useState<ReadonlySet<string>>(new Set());
  const working = useRef(false);
  const stacked = useViewport().width <= STACKED_PX;
  const focusQueued = useRef<string | null>(null);

  const go = started === key || !manual;
  const askKey = `${key}/${attempt}`;
  const load: Load =
    answer?.key === askKey ? answer.load : { status: "loading" };

  useEffect(() => {
    if (!go) return;
    const ctl = new AbortController();
    api.releases(titleId, episodeId, ctl.signal).then(
      (data) =>
        !ctl.signal.aborted &&
        setAnswer({ key: askKey, load: { status: "ok", data } }),
      (e) =>
        !ctl.signal.aborted &&
        !isAbort(e) &&
        setAnswer({
          key: askKey,
          load: { status: "error", message: messageOf(e) },
        }),
    );
    return () => ctl.abort();
  }, [api, titleId, episodeId, askKey, go]);

  const candidates = load.status === "ok" ? load.data.candidates : NONE;
  const first = candidates[0]?.name;
  useEffect(() => {
    if (first !== undefined) onRanked?.(first);
  }, [first, onRanked]);
  const seen = new Map<string, number>();
  for (const r of candidates)
    seen.set(
      splitQuality(r.quality).res,
      (seen.get(splitQuality(r.quality).res) ?? 0) + 1,
    );
  const resolutions = [...seen.entries()].sort(
    (a, b) => parseInt(b[0]) - parseInt(a[0]),
  );
  const [sort, setSort] = useState<{
    by: "rank" | "size" | "quality";
    dir: 1 | -1;
  }>({ by: "rank", dir: 1 });
  const filtered =
    res === "all"
      ? candidates
      : candidates.filter((r) => splitQuality(r.quality).res === res);
  const sortKey = (r: Release) =>
    sort.by === "size"
      ? r.sizeBytes
      : parseInt(splitQuality(r.quality).res) || 0;
  const shown =
    sort.by === "rank"
      ? filtered
      : [...filtered].sort((a, b) => (sortKey(a) - sortKey(b)) * sort.dir);
  const sortBy = (by: "size" | "quality") =>
    setSort((s) =>
      s.by === by ? { by, dir: (s.dir * -1) as 1 | -1 } : { by, dir: -1 },
    );

  const grab = async (r: Release, button: HTMLButtonElement) => {
    if (working.current) return;
    working.current = true;
    setBusy(r.id);
    setError(null);
    try {
      await api.grab(titleId, r.id, episodeId, hasFile);
      if (document.activeElement === button) focusQueued.current = r.id;
      setQueued((q) => new Set(q).add(`${key}/${r.id}`));
      onToast(`Downloading soon: ${r.name}`);
      api.title(titleId).then(onChanged, () => {});
    } catch (e) {
      setError(messageOf(e));
    } finally {
      working.current = false;
      setBusy(null);
    }
  };

  const act = (r: Release, pick: "plain" | "anyway" | undefined, i: number) => {
    const word = hasFile
      ? pick === "anyway"
        ? "Replace anyway"
        : "Replace file"
      : pick === "anyway"
        ? "Download anyway"
        : "Download";
    return queued.has(`${key}/${r.id}`) ? (
      <span
        className="rl-queued"
        tabIndex={-1}
        ref={(mark) => {
          if (!mark || focusQueued.current !== r.id) return;
          focusQueued.current = null;
          mark.focus({ preventScroll: true });
        }}
      >
        Queued
      </span>
    ) : (
      pick && (
        <button
          type="button"
          className="btn-small"
          data-pick={i}
          aria-label={`${word} ${r.name}`}
          aria-disabled={busy === r.id}
          onClick={(e) => grab(r, e.currentTarget)}
        >
          {word}
        </button>
      )
    );
  };

  const tableRow = (
    r: Release,
    i: number,
    opts: { top?: boolean; why?: string; pick?: "plain" | "anyway" },
  ) => {
    const { res: q } = splitQuality(r.quality);
    const picked = opts.top && r.name !== onDisk;
    return (
      <div
        key={r.id}
        role="row"
        className="rt-row"
        data-top={picked ? "true" : undefined}
        data-dropped={opts.why ? "true" : undefined}
      >
        <span className="rt-q" role="cell">
          <b>{q}</b>
        </span>
        <span className="rt-file" role="cell">
          {atDots(r.name)}
          <span className="rt-marks">
            <Marks {...releaseMarks(r)} codec />
            {picked && <PickMark />}
          </span>
          {opts.why && <small className="rl-why">{opts.why}</small>}
        </span>
        <span className="rt-src" role="cell">
          {r.source}
        </span>
        <span className="rt-c" role="cell" data-cached={r.cached}>
          <i aria-hidden="true" />
          {r.cached ? "Cached" : "Uncached"}
        </span>
        <span className="rt-size" role="cell">
          {bytesOf(r.sizeBytes)}
        </span>
        <span className="rt-act" role="cell">
          {act(r, opts.pick, i)}
        </span>
      </div>
    );
  };

  const sortHead = (by: "size" | "quality", word: string) => (
    <span
      role="columnheader"
      className={by === "size" ? "rt-h-size" : undefined}
      aria-sort={
        sort.by === by
          ? sort.dir === 1
            ? "ascending"
            : "descending"
          : undefined
      }
    >
      {stacked ? (
        word
      ) : (
        <button type="button" onClick={() => sortBy(by)}>
          {word}
          {sort.by === by ? (sort.dir === 1 ? " ↑" : " ↓") : ""}
        </button>
      )}
    </span>
  );

  const head = (
    <div role="rowgroup">
      <div className="rt-head" role="row">
        {sortHead("quality", "Quality")}
        <span role="columnheader">Release</span>
        <span role="columnheader">Source</span>
        <span role="columnheader">Cache</span>
        {sortHead("size", "Size")}
        <span role="columnheader">
          <span className="sr">Action</span>
        </span>
      </div>
    </div>
  );

  if (!go) {
    return (
      <EmptyState
        fit="inline"
        tone="info"
        action={{ label: "Choose release", onClick: () => setStarted(key) }}
      >
        Choose the file for <strong>{what}</strong> by hand.
      </EmptyState>
    );
  }
  if (load.status === "loading") {
    return <ReleasesSkeleton say={`Searching releases for ${what}`} />;
  }
  if (load.status === "error") {
    return (
      <ErrorState
        fit="inline"
        action={{ label: "Try again", onClick: () => setAttempt((n) => n + 1) }}
      >
        {load.message}
      </ErrorState>
    );
  }

  const { dropped } = load.data;
  // The fold counts marquee's own order, so a chosen sort or resolution shows everything it matches.
  const inOrder = res === "all" && sort.by === "rank";
  const folded = inOrder && shown.length > FIRST + 1;
  const lead = folded && !folds.more ? shown.slice(0, FIRST) : shown;
  const later = folded ? shown.length - FIRST : 0;
  return (
    <div className="rl rl-t">
      {candidates.length > 0 && (inOrder || resolutions.length > 1) && (
        <div className="rl-head">
          <p className="rl-count">{inOrder ? "Best first" : ""}</p>
          {resolutions.length > 1 && (
            <div
              className="rl-filters"
              role="group"
              aria-label="Filter by resolution"
            >
              <button
                type="button"
                className="rl-chip"
                aria-pressed={res === "all"}
                onClick={() => setRes("all")}
              >
                All
              </button>
              {resolutions.map(([r]) => (
                <button
                  key={r}
                  type="button"
                  className="rl-chip"
                  aria-pressed={res === r}
                  onClick={() => setRes(r)}
                >
                  {r}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      {candidates.length > 0 ? (
        <div className="rl-main">
          <div role="table" aria-label={`Releases for ${what}`}>
            {head}
            <div className="rt-list" role="rowgroup">
              {lead.map((r, i) =>
                tableRow(r, i, { top: inOrder && i === 0, pick: "plain" }),
              )}
            </div>
          </div>
          {later > 0 && (
            <button
              type="button"
              className="fold-btn rl-fold"
              data-fold="more"
              aria-expanded={folds.more}
              aria-label={`Show ${later} more releases`}
              onClick={() => setFolds((f) => ({ ...f, more: !f.more }))}
            >
              {`Show ${later} more`}
              <IconChevron open={folds.more} />
            </button>
          )}
        </div>
      ) : (
        <EmptyState
          fit="inline"
          action={{
            label: "Try again",
            onClick: () => setAttempt((n) => n + 1),
          }}
        >
          {dropped.length > 0 ? (
            <>
              None of the releases for <strong>{what}</strong> fit the profile.
              The rejected ones are below.
            </>
          ) : (
            <>
              No releases for <strong>{what}</strong>
              {what !== titleName && ` in ${titleName}`} yet.
            </>
          )}
        </EmptyState>
      )}
      {dropped.length > 0 && (
        <div className="rl-skipped">
          <button
            type="button"
            className="fold-btn rl-fold"
            data-fold="dropped"
            aria-expanded={folds.dropped}
            aria-label={`Rejected releases, ${dropped.length}`}
            onClick={() => setFolds((f) => ({ ...f, dropped: !f.dropped }))}
          >
            Rejected releases
            <IconChevron open={folds.dropped} />
          </button>
          {folds.dropped && (
            <>
              <p className="rl-skip-note">
                These do not fit the profile. You can still choose one.
              </p>
              <div role="table" aria-label="Rejected releases">
                <div className="sr" role="rowgroup">
                  <div role="row">
                    {COLUMNS.map((c) => (
                      <span key={c} role="columnheader">
                        {c}
                      </span>
                    ))}
                  </div>
                </div>
                <div className="rt-list" role="rowgroup">
                  {dropped.map((d, i) =>
                    tableRow(d.release, i, {
                      why: d.message,
                      pick: PICKABLE_DROPS.has(d.reason) ? "anyway" : undefined,
                    }),
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
