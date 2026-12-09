import {
  useEffect,
  useId,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import type { Download, SubtitleFile, Title } from "./api/types";
import type { Api } from "./api/client";
import { codeOf } from "./episodes";
import {
  episodeInput,
  flowOf,
  focusEpisode,
  movieInput,
  type Flow,
  type FlowInput,
  type StepKey,
  type StepStatus,
} from "./flow";
import { Dot, type Shape } from "./Dot";
import { IconChevron, IconList } from "./icons";
import { subtitleLabel, SubtitleNote } from "./Subtitles";
import { Tip } from "./Tip";
import { useLive } from "./useLive";
import { ago, bytesOf, inHours, tagWord } from "./words";
import "./workflow.css";

const MOVING = new Set(["caching", "downloading", "stalled"]);

// The release marquee is fetching lives in the download queue, not on the title. It is read once, then
// progress events patch it; only a missed stretch of the stream or another download reads it again.
function useDownload(
  api: Api,
  input: FlowInput | null,
  titleId: string,
  episode?: string,
) {
  const [found, setFound] = useState<{ key: string; dl: Download | null }>();
  const [reads, setReads] = useState(0);
  const key = `${titleId}/${episode}/${input?.state}`;
  const wanted = !!input && MOVING.has(input.state) && !input.download;
  useEffect(() => {
    if (!wanted) return;
    const ctl = new AbortController();
    api.downloads(ctl.signal).then(
      (q) =>
        !ctl.signal.aborted &&
        setFound({
          key,
          dl:
            q.downloads.find(
              (d) =>
                d.titleId === titleId &&
                (episode === undefined || d.episode === episode),
            ) ?? null,
        }),
      () => {},
    );
    return () => ctl.abort();
  }, [api, key, titleId, episode, wanted, reads]);
  useLive(api, (e) => {
    if (e.type === "reconnected") return setReads((n) => n + 1);
    if (
      e.type !== "progress" ||
      e.data.titleId !== titleId ||
      e.data.episode !== episode ||
      // A read still in flight must not be restarted by every event, or it never lands.
      found?.key !== key
    )
      return;
    const { downloadId, state, percent, bytesDone, bytesTotal } = e.data;
    const { bytesPerSecond } = e.data;
    if (found.dl?.id !== downloadId) {
      setFound(undefined);
      return setReads((n) => n + 1);
    }
    setFound({
      key,
      dl: {
        ...found.dl,
        state,
        percent,
        bytesDone,
        bytesTotal,
        bytesPerSecond,
      },
    });
  });
  return found?.key === key ? found.dl : null;
}

function useInput(
  api: Api,
  t: Title,
  base: FlowInput | null,
  episode?: string,
): FlowInput | null {
  const download = useDownload(api, base, t.id, episode);
  if (!base) return null;
  return base.download ? base : { ...base, download };
}

const WORD: Record<StepStatus, string> = {
  done: "done",
  now: "next",
  live: "in progress",
  todo: "not yet",
  failed: "stopped",
  skipped: "skipped",
};

const SAID: Record<Flow["phase"], string> = {
  unmonitored: "Not monitored",
  waiting: "Waiting for the next search",
  searching: "Searching",
  not_found: "Nothing found",
  queued: "Release chosen",
  caching: "Caching on TorBox",
  downloading: "Downloading",
  stalled: "Stalled",
  checking: "Checking the file",
  dry_run: "Dry run, nothing downloaded",
  done: "In the library",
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

function timeLeft(dl: Download) {
  if (dl.bytesPerSecond <= 0 || dl.bytesTotal <= dl.bytesDone) return null;
  const s = (dl.bytesTotal - dl.bytesDone) / dl.bytesPerSecond;
  if (s < 60) return "under a minute left";
  if (s < 3600) return `${Math.round(s / 60)} min left`;
  return `${Math.round(s / 3600)} h left`;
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
        return when ? `Next search ${when}` : "Waiting for its turn";
      return null;
    case "release":
      if (status === "done" || status === "now")
        return flow.release ?? "Chosen";
      return null;
    case "download":
      if (status === "live")
        return `${flow.phase === "caching" ? "Caching" : input.paused ? "Paused" : "Downloading"} ${percent}%`;
      if (status === "failed") return "Stalled";
      if (status === "skipped") return "Skipped: dry run";
      if (status === "done")
        return input.file
          ? bytesOf(input.file.sizeBytes)
          : input.download && input.download.bytesTotal > 0
            ? bytesOf(input.download.bytesTotal)
            : "Done";
      return null;
    case "library":
      if (status === "done") return "In the library";
      if (status === "live")
        return input.download?.state === "importing"
          ? "Moving it in"
          : "Checking the file";
      return null;
  }
}

interface Detail {
  head: string;
  tone?: "bad" | "warn";
  lead: ReactNode;
  facts: ReactNode;
}

function Bar({ percent, label }: { percent: number; label: string }) {
  return (
    <div
      className="wkf-bar"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
    >
      <i style={{ transform: `scaleX(${Math.min(100, percent) / 100})` }} />
    </div>
  );
}

function detailOf(
  flow: Flow,
  input: FlowInput,
  subtitle: SubtitleFile | undefined,
  now: Date,
): Detail {
  const dl = input.download;
  const percent = dl?.percent ?? input.percent ?? 0;
  const name = flow.release && <p className="wkf-name">{flow.release}</p>;
  const when = nextTry(input.nextSearchAt, now);
  const text = (t: ReactNode) => <p className="wkf-text">{t}</p>;
  const none = { facts: null };
  switch (flow.phase) {
    case "unmonitored":
      return {
        head: "Not monitored",
        lead: text("marquee does not look for it until it is monitored again."),
        ...none,
      };
    case "waiting":
      return {
        head: when ? `Next search ${when}` : "Waiting for its turn to search",
        lead:
          flow.last?.kind === "failed" &&
          text(`Last try: ${flow.last.message}`),
        ...none,
      };
    case "searching":
      return {
        head: "Searching AIOStreams",
        lead: text("Looking for a release that fits the profile."),
        ...none,
      };
    case "not_found":
      return {
        head: `Nothing found${when ? ` · next try ${when}` : ""}`,
        tone: "bad",
        lead: flow.last && text(flow.last.message),
        ...none,
      };
    case "queued":
      return {
        head: "Release chosen",
        lead: (
          <>
            {name}
            {text(
              `${dl && dl.bytesTotal > 0 ? `${bytesOf(dl.bytesTotal)} · ` : ""}Waiting for a download slot.`,
            )}
          </>
        ),
        ...none,
      };
    case "caching":
      return {
        head: `Caching on TorBox · ${percent}%`,
        lead: (
          <>
            {name}
            <Bar percent={percent} label="Caching on TorBox" />
            {text(
              "TorBox fetches the release first; marquee downloads it after.",
            )}
          </>
        ),
        ...none,
      };
    case "downloading": {
      const left = dl && timeLeft(dl);
      return {
        head: `${input.paused ? "Paused" : "Downloading"} · ${percent}%`,
        lead: (
          <>
            {name}
            <Bar percent={percent} label="Downloading" />
            {dl && dl.bytesTotal > 0 && (
              <p className="wkf-text wkf-num">
                {bytesOf(dl.bytesDone)} of {bytesOf(dl.bytesTotal)}
                {dl.bytesPerSecond > 0 && ` · ${bytesOf(dl.bytesPerSecond)}/s`}
                {left && ` · ${left}`}
              </p>
            )}
          </>
        ),
        ...none,
      };
    }
    case "stalled":
      return {
        head: "Stalled",
        tone: "bad",
        lead: (
          <>
            {name}
            {text(
              "No data has arrived for a while. If it stays stuck, marquee drops it and tries the next release.",
            )}
          </>
        ),
        ...none,
      };
    case "checking":
      return {
        head:
          dl?.state === "importing"
            ? "Moving it into the library"
            : "Checking the file",
        lead: name,
        ...none,
      };
    case "dry_run":
      return {
        head: "Dry run · nothing downloaded",
        tone: "warn",
        lead: (
          <>
            {name}
            {text(
              "marquee chose this release and stopped there, because dry run is on.",
            )}
          </>
        ),
        ...none,
      };
    case "done":
      return {
        head: "In the library",
        lead: subtitle && <SubtitleNote file={subtitle} />,
        facts: (input.file || subtitle) && (
          <FileFacts file={input.file} subtitle={subtitle} />
        ),
      };
  }
}

function FileFacts({
  file,
  subtitle,
}: {
  file?: FlowInput["file"];
  subtitle?: SubtitleFile;
}) {
  const quality = [file?.resolution, file?.quality].filter(Boolean).join(" ");
  return (
    <div className="wkf-file" role="group" aria-label="File on disk">
      {file && <p className="wkf-name">{file.name}</p>}
      <dl className="wkf-facts">
        {quality && (
          <div>
            <dt>Quality</dt>
            <dd>{quality}</dd>
          </div>
        )}
        {file?.tags && file.tags.length > 0 && (
          <div>
            <dt>Format</dt>
            <dd className="rl-tags wkf-tags">
              {file.tags.map((t) => (
                <span key={t} className="rl-tag">
                  {tagWord(t)}
                </span>
              ))}
            </dd>
          </div>
        )}
        {file && (
          <div>
            <dt>Size</dt>
            <dd>{bytesOf(file.sizeBytes)}</dd>
          </div>
        )}
        {subtitle && (
          <div>
            <dt>Subtitles</dt>
            <dd className="wkf-sub" data-sub={subtitle.state}>
              {subtitleLabel(subtitle)}
            </dd>
          </div>
        )}
        {file?.importedAt && (
          <div>
            <dt>Imported</dt>
            <dd>
              <time
                dateTime={file.importedAt}
                title={new Date(file.importedAt).toLocaleString()}
              >
                {ago(file.importedAt)}
              </time>
            </dd>
          </div>
        )}
        {file?.release && (
          <div className="wkf-release">
            <dt>Release</dt>
            <dd>{file.release}</dd>
          </div>
        )}
      </dl>
    </div>
  );
}

function TipButton({
  label,
  icon,
  onClick,
  ...rest
}: {
  label: string;
  icon: ReactNode;
  onClick: () => void;
  "aria-expanded"?: boolean;
  "aria-controls"?: string;
}) {
  return (
    <Tip text={label}>
      <button
        type="button"
        className="ts-act ts-quiet wkf-tip"
        onClick={onClick}
        {...rest}
      >
        {icon}
      </button>
    </Tip>
  );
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

function Track({
  flow,
  input,
  now,
}: {
  flow: Flow;
  input: FlowInput;
  now: Date;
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
          (i < at || s.status === "done") &&
          summaryOf(s.key, s.status, flow, input, now);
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
                said={s.key === "release" ? sum : lower(sum)}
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

function actsOf(flow: Flow, choose?: () => void, wrongFile?: ReactNode) {
  const offer = choose && flow.phase !== "searching";
  if (!offer && !wrongFile) return null;
  return (
    <div className="wkf-acts">
      {offer && (
        <TipButton
          label={
            flow.phase === "done"
              ? "Choose another release"
              : "Choose a release yourself"
          }
          icon={<IconList />}
          onClick={choose}
        />
      )}
      {wrongFile}
    </div>
  );
}

interface Props {
  api: Api;
  title: Title;
  subtitle?: SubtitleFile;
  // Opens the releases to pick one by hand; for a series, the episode's row.
  onChoose: (episodeId?: string) => void;
  wrongFile?: ReactNode;
  paused?: boolean;
}

export function Workflow({
  api,
  title: t,
  subtitle,
  onChoose,
  wrongFile,
  paused,
}: Props) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const series = t.kind === "series";
  const focus = series ? focusEpisode(t) : null;
  const episode = t.monitored === false ? undefined : focus?.episode;
  const base: FlowInput | null = !series
    ? movieInput(t)
    : t.monitored === false
      ? { state: "missing", monitored: false, history: [] }
      : focus
        ? episodeInput(t, focus.episode)
        : null;
  const fetched = useInput(api, t, base, episode?.id);
  if (!fetched) return null;
  const input = {
    ...fetched,
    paused: paused ?? fetched.download?.state === "paused",
  };
  const now = new Date();
  const flow = flowOf(input);
  const code = focus && episode ? codeOf(focus.season, episode.number) : "";
  const what = episode ? `${code} ${episode.name}` : t.title;
  const detail = detailOf(flow, input, subtitle, now);
  const acts = actsOf(flow, () => onChoose(episode?.id), wrongFile);
  const more = !!detail.lead || !!detail.facts || !!acts;

  return (
    <section
      className="ts-sec wkf"
      data-phase={flow.phase}
      aria-label={`Progress of ${what}`}
    >
      {episode && (
        <p className="wkf-for">
          <span className="wkf-code">{code}</span>
          {episode.name}
        </p>
      )}
      <p className="sr" aria-live="polite">
        {flow.phase === "downloading" && input.paused
          ? "Paused"
          : SAID[flow.phase]}
      </p>
      <div className="wkf-line">
        <Track flow={flow} input={input} now={now} />
        <p className="wkf-head" data-tone={detail.tone}>
          {detail.head}
        </p>
        <span className="wkf-line-acts">
          {more && (
            <TipButton
              label={open ? "Hide details" : "Show details"}
              icon={<IconChevron open={open} />}
              aria-expanded={open}
              aria-controls={id}
              onClick={() => setOpen((o) => !o)}
            />
          )}
        </span>
      </div>
      {more && open && (
        <div className="wkf-detail" id={id} key={flow.phase}>
          {detail.lead}
          {detail.facts}
          {acts}
        </div>
      )}
    </section>
  );
}
