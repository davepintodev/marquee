import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import type { Api } from "./api/client";
import type { Download, SubtitleFile, Title } from "./api/types";
import { codeOf } from "./episodes";
import {
  episodeInput,
  flowOf,
  focusEpisode,
  movieInput,
  type Flow,
  type FlowInput,
  type StepStatus,
} from "./flow";
import { sampleFlow } from "./flowSample";
import { IconCheck, IconList } from "./icons";
import { useFlowForce } from "./look";
import { subtitleLabel, SubtitleNote } from "./Subtitles";
import { ago, bytesOf, inHours, tagWord } from "./words";
import "./workflow.css";

interface Props {
  api: Api;
  title: Title;
  subtitle?: SubtitleFile;
  // Opens the releases to pick one by hand; for a series, the episode's row.
  onChoose: (episodeId?: string) => void;
  choosing: boolean;
  wrongFile?: ReactNode;
}

const MOVING = new Set(["caching", "downloading", "stalled"]);

// The release marquee is fetching lives in the download queue, not on the title.
function useDownload(
  api: Api,
  input: FlowInput | null,
  titleId: string,
  episode?: string,
) {
  const [found, setFound] = useState<{ key: string; dl: Download | null }>();
  const key = `${titleId}/${input?.state}/${(input?.percent ?? 0) >= 100}`;
  const wanted = !!input && MOVING.has(input.state) && !input.download;
  useEffect(() => {
    if (!wanted) return;
    const ctl = new AbortController();
    api.downloads(ctl.signal).then(
      (q) =>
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
  }, [api, key, titleId, episode, wanted]);
  return found?.key === key ? found.dl : null;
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

function Rail({ flow }: { flow: Flow }) {
  const at = flow.steps.findIndex(
    (s) => s.status === "now" || s.status === "live" || s.status === "failed",
  );
  return (
    <ol className="wkf-rail" aria-label="Steps">
      {flow.steps.map((s, i) => (
        <li
          key={s.key}
          className="wkf-step"
          data-status={s.status}
          style={{ "--i": i } as CSSProperties}
          aria-current={i === at ? "step" : undefined}
        >
          <span className="wkf-dot" aria-hidden="true">
            {s.status === "done" && <IconCheck />}
            {s.status === "failed" && <b>!</b>}
          </span>
          <span className="wkf-label">
            {s.label}
            <span className="sr">, {WORD[s.status]}</span>
          </span>
        </li>
      ))}
    </ol>
  );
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

function timeLeft(dl: Download) {
  if (dl.bytesPerSecond <= 0 || dl.bytesTotal <= dl.bytesDone) return null;
  const s = (dl.bytesTotal - dl.bytesDone) / dl.bytesPerSecond;
  if (s < 60) return "under a minute left";
  if (s < 3600) return `${Math.round(s / 60)} min left`;
  return `${Math.round(s / 3600)} h left`;
}

function nextTry(next: string | null | undefined, now: Date) {
  if (!next) return null;
  const left = inHours(next, now);
  return left === "moments" ? "shortly" : `in ${left}`;
}

function Panel({
  flow,
  input,
  subtitle,
  choose,
  wrongFile,
}: {
  flow: Flow;
  input: FlowInput;
  subtitle?: SubtitleFile;
  choose: ReactNode;
  wrongFile?: ReactNode;
}) {
  const now = new Date();
  const dl = input.download;
  const percent = dl?.percent ?? input.percent ?? 0;
  const name = flow.release && <p className="wkf-name">{flow.release}</p>;
  const failedBefore = flow.last?.kind === "failed" && flow.last.message;
  const when = nextTry(input.nextSearchAt, now);

  switch (flow.phase) {
    case "unmonitored":
      return (
        <>
          <p className="wkf-head">Not monitored</p>
          <p className="wkf-text">
            marquee does not look for it until it is monitored again.
          </p>
          <div className="wkf-acts">{choose}</div>
        </>
      );
    case "waiting":
      return (
        <>
          <p className="wkf-head">
            {when ? `Next search ${when}` : "Waiting for its turn to search"}
          </p>
          {failedBefore && (
            <p className="wkf-text">Last try: {flow.last!.message}</p>
          )}
          <div className="wkf-acts">{choose}</div>
        </>
      );
    case "searching":
      return (
        <>
          <p className="wkf-head">Searching AIOStreams</p>
          <p className="wkf-text">
            Looking for a release that fits the profile.
          </p>
        </>
      );
    case "not_found":
      return (
        <>
          <p className="wkf-head" data-tone="bad">
            Nothing found{when ? ` · next try ${when}` : ""}
          </p>
          {flow.last && <p className="wkf-text">{flow.last.message}</p>}
          <div className="wkf-acts">{choose}</div>
        </>
      );
    case "queued":
      return (
        <>
          <p className="wkf-head">Release chosen</p>
          {name}
          <p className="wkf-text">
            {dl && dl.bytesTotal > 0 && `${bytesOf(dl.bytesTotal)} · `}
            Waiting for a download slot.
          </p>
        </>
      );
    case "caching":
      return (
        <>
          <p className="wkf-head">Caching on TorBox · {percent}%</p>
          {name}
          <Bar percent={percent} label="Caching on TorBox" />
          <p className="wkf-text">
            TorBox fetches the release first; marquee downloads it after.
          </p>
        </>
      );
    case "downloading": {
      const left = dl && timeLeft(dl);
      return (
        <>
          <p className="wkf-head">Downloading · {percent}%</p>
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
      );
    }
    case "stalled":
      return (
        <>
          <p className="wkf-head" data-tone="bad">
            Stalled
          </p>
          {name}
          <p className="wkf-text">
            No data has arrived for a while. If it stays stuck, marquee drops it
            and tries the next release.
          </p>
          <div className="wkf-acts">{choose}</div>
        </>
      );
    case "checking":
      return (
        <>
          <p className="wkf-head">
            {dl?.state === "importing"
              ? "Moving it into the library"
              : "Checking the file"}
          </p>
          {name}
        </>
      );
    case "dry_run":
      return (
        <>
          <p className="wkf-head" data-tone="warn">
            Dry run · nothing downloaded
          </p>
          {name}
          <p className="wkf-text">
            marquee chose this release and stopped there, because dry run is on.
          </p>
          <div className="wkf-acts">{choose}</div>
        </>
      );
    case "done":
      return (
        <>
          <p className="wkf-head">In the library</p>
          {(input.file || subtitle) && (
            <FileFacts file={input.file} subtitle={subtitle} />
          )}
          {subtitle && <SubtitleNote file={subtitle} />}
          <div className="wkf-acts">
            {choose}
            {wrongFile}
          </div>
        </>
      );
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
            <dd
              className="wkf-sub"
              data-sub={subtitle.state}
              title={subtitle.reason || undefined}
            >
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

export function Workflow({
  api,
  title: t,
  subtitle,
  onChoose,
  choosing,
  wrongFile,
}: Props) {
  const forced = useFlowForce();
  const focus = t.kind === "series" ? focusEpisode(t) : null;
  let base: FlowInput | null =
    t.kind === "movie"
      ? movieInput(t)
      : t.monitored === false
        ? { state: "missing", monitored: false, history: [] }
        : focus
          ? episodeInput(t, focus.episode)
          : null;
  if (import.meta.env.VITE_LOOK_SWITCHER === "1" && forced)
    base = sampleFlow(
      base ?? { state: "wanted", monitored: true, history: [] },
      forced,
      t.title,
    );
  const download = useDownload(api, base, t.id, focus?.episode.id);
  if (!base) return null;
  const input = base.download ? base : { ...base, download };
  const flow = flowOf(input);
  const episode = t.monitored === false ? undefined : focus?.episode;
  const code = focus && episode ? codeOf(focus.season, episode.number) : "";
  const what = episode ? `${code} ${episode.name}` : t.title;

  const choose = !choosing && flow.phase !== "searching" && (
    <button
      type="button"
      className="ts-act ts-quiet wkf-choose"
      onClick={() => onChoose(episode?.id)}
    >
      <IconList />
      <span className="ts-act-label">
        {flow.phase === "done"
          ? "Choose another release"
          : "Choose a release yourself"}
      </span>
    </button>
  );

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
      <Rail flow={flow} />
      <p className="sr" aria-live="polite">
        {SAID[flow.phase]}
      </p>
      <div className="wkf-panel" key={flow.phase}>
        <Panel
          flow={flow}
          input={input}
          subtitle={subtitle}
          choose={choose}
          wrongFile={wrongFile}
        />
      </div>
    </section>
  );
}
