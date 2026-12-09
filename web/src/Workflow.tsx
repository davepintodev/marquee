import type { CSSProperties } from "react";
import type { Download, Episode, Title } from "./api/types";
import {
  episodeInput,
  flowOf,
  movieInput,
  type Flow,
  type FlowInput,
  type StepKey,
  type StepStatus,
} from "./flow";
import { Dot, type Shape } from "./Dot";
import { Tip } from "./Tip";
import { bytesOf, inHours } from "./words";
import "./workflow.css";

const WORD: Record<StepStatus, string> = {
  done: "done",
  now: "next",
  live: "in progress",
  todo: "not yet",
  failed: "stopped",
  skipped: "skipped",
};

const FOCUS: StepStatus[] = ["now", "live", "failed", "skipped"];

function focusOf(flow: Flow) {
  const i = flow.steps.findIndex((s) => FOCUS.includes(s.status));
  return i >= 0 ? i : flow.phase === "done" ? flow.steps.length - 1 : 0;
}

const SHAPE: Record<StepStatus, Shape> = {
  done: "check",
  now: "core",
  live: "core",
  todo: "ring",
  failed: "alert",
  skipped: "dashed",
};

const StepDot = ({ status }: { status: StepStatus }) => (
  <Dot shape={SHAPE[status]} />
);

function nextTry(next: string | null | undefined, now: Date) {
  if (!next) return null;
  const left = inHours(next, now);
  return left === "moments" ? "shortly" : `in ${left}`;
}

function summaryOf(
  key: StepKey,
  status: StepStatus,
  flow: Flow,
  input: FlowInput,
  now: Date,
): string | null {
  const percent = input.download?.percent ?? input.percent ?? 0;
  const when = nextTry(input.nextSearchAt, now);
  switch (key) {
    case "search":
      if (flow.phase === "unmonitored") return "Not monitored";
      if (status === "done") return "Found a release";
      if (status === "live") return "Searching now";
      if (status === "failed")
        return when ? `Nothing found · next try ${when}` : "Nothing found";
      if (status === "now")
        return when ? `Next search ${when}` : "Queued for search";
      return null;
    case "release":
      if (status === "done" || status === "now")
        return flow.release ?? "Chosen";
      return null;
    case "download":
      if (status === "live")
        return `${flow.phase === "caching" ? "Fetching on TorBox" : input.paused ? "Paused" : "Downloading"} ${percent}%`;
      if (status === "failed") return "Stuck";
      if (status === "skipped") return "Dry run: nothing downloaded";
      if (status === "done")
        return input.file
          ? bytesOf(input.file.sizeBytes)
          : input.download && input.download.bytesTotal > 0
            ? bytesOf(input.download.bytesTotal)
            : "Done";
      return null;
    case "library":
      if (status === "done") return "Added to library";
      if (status === "live")
        return input.download?.state === "importing"
          ? "Adding to library"
          : "Checking the file";
      return null;
  }
}

// Steps already behind the title explain themselves in their tip.
function TipDot({
  step,
  said,
  status,
}: {
  step: string;
  said: string;
  status: StepStatus;
}) {
  const name = `${step}, ${WORD[status]} · ${said}`;
  return (
    <Tip text={`${step} · ${said}`} glyph>
      <button type="button" className="wkf-dot-btn" aria-label={name}>
        <StepDot status={status} />
        <span className="wkf-label sr">{name}</span>
      </button>
    </Tip>
  );
}

export function Track({
  flow,
  input,
  now,
  note,
}: {
  flow: Flow;
  input: FlowInput;
  now: Date;
  note?: string;
}) {
  const at = focusOf(flow);
  return (
    <ol className="wkf-track" aria-label="Steps">
      {flow.steps.map((s, i) => {
        const label = (
          <>
            {s.label}
            <span className="sr">, {WORD[s.status]}</span>
          </>
        );
        const sum =
          ((i < at || s.status === "done") &&
            summaryOf(s.key, s.status, flow, input, now)) ||
          (i === at && note);
        return (
          <li
            key={s.key}
            className="wkf-step"
            data-status={s.status}
            style={{ "--i": i } as CSSProperties}
            aria-current={
              i === at && flow.phase !== "done" ? "step" : undefined
            }
          >
            {sum ? (
              <TipDot
                step={s.label}
                status={s.status}
                said={s.key === "release" || sum === note ? sum : lower(sum)}
              />
            ) : (
              <>
                <StepDot status={s.status} />
                <span className="wkf-label sr">{label}</span>
              </>
            )}
          </li>
        );
      })}
    </ol>
  );
}

const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

export function rowFlow(
  t: Title,
  episode: Episode | undefined,
  download: Download | null,
  paused: boolean,
) {
  const input = {
    ...(episode ? episodeInput(t, episode, download) : movieInput(t, download)),
    paused,
  };
  return { flow: flowOf(input), input };
}
