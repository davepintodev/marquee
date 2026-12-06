import {
  useEffect,
  useId,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import type {
  Download,
  Episode,
  Season,
  SubtitleFile,
  Title,
} from "./api/types";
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
import { sampleFlow } from "./flowSample";
import { IconCheck, IconChevron, IconList } from "./icons";
import {
  useFlowForce,
  useFlowLayout,
  useSeriesMode,
  type Layout,
} from "./look";
import { subtitleLabel, SubtitleNote } from "./Subtitles";
import { ago, bytesOf, inHours, tagWord } from "./words";
import "./workflow.css";

const MOVING = new Set(["caching", "downloading", "stalled"]);

// The release marquee is fetching lives in the download queue, not on the title.
function useDownload(
  api: Api,
  input: FlowInput | null,
  titleId: string,
  episode?: string,
) {
  const [found, setFound] = useState<{ key: string; dl: Download | null }>();
  const key = `${titleId}/${episode}/${input?.state}/${(input?.percent ?? 0) >= 100}`;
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

function useInput(
  api: Api,
  t: Title,
  base: FlowInput | null,
  episode?: string,
): FlowInput | null {
  const forced = useFlowForce();
  let input = base;
  if (import.meta.env.VITE_LOOK_SWITCHER === "1" && forced)
    input = sampleFlow(
      base ?? { state: "wanted", monitored: true, history: [] },
      forced,
      t.title,
    );
  const download = useDownload(api, input, t.id, episode);
  if (!input) return null;
  return input.download ? input : { ...input, download };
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

function Dot({ status }: { status: StepStatus }) {
  return (
    <span className="wkf-dot" aria-hidden="true">
      {status === "done" && <IconCheck />}
      {status === "failed" && <b>!</b>}
    </span>
  );
}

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
        return `${flow.phase === "caching" ? "Caching" : "Downloading"} ${percent}%`;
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
  releaseOnStep = false,
): Detail {
  const dl = input.download;
  const percent = dl?.percent ?? input.percent ?? 0;
  const name = !releaseOnStep && flow.release && (
    <p className="wkf-name">{flow.release}</p>
  );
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
        head: `Downloading · ${percent}%`,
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
          <FileFacts
            file={input.file}
            subtitle={subtitle}
            release={!releaseOnStep}
          />
        ),
      };
  }
}

function FileFacts({
  file,
  subtitle,
  release,
}: {
  file?: FlowInput["file"];
  subtitle?: SubtitleFile;
  release: boolean;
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
        {release && file?.release && (
          <div className="wkf-release">
            <dt>Release</dt>
            <dd>{file.release}</dd>
          </div>
        )}
      </dl>
    </div>
  );
}

export function TipButton({
  label,
  icon,
  className = "",
  onClick,
  ...rest
}: {
  label: string;
  icon: ReactNode;
  className?: string;
  onClick: () => void;
  "aria-expanded"?: boolean;
  "aria-controls"?: string;
}) {
  return (
    <button
      type="button"
      className={`ts-act ts-quiet wkf-tip ${className}`}
      onClick={onClick}
      {...rest}
    >
      {icon}
      <span className="ts-act-label">{label}</span>
    </button>
  );
}

function Head({ d }: { d: Detail }) {
  return (
    <p className="wkf-head" data-tone={d.tone}>
      {d.head}
    </p>
  );
}

function Track({ flow, labels }: { flow: Flow; labels: boolean }) {
  const at = focusOf(flow);
  return (
    <ol className="wkf-track" data-labels={labels} aria-label="Steps">
      {flow.steps.map((s, i) => (
        <li
          key={s.key}
          className="wkf-step"
          data-status={s.status}
          style={{ "--i": i } as CSSProperties}
          aria-current={i === at && flow.phase !== "done" ? "step" : undefined}
        >
          <Dot status={s.status} />
          <span className={labels ? "wkf-label" : "wkf-label sr"}>
            {s.label}
            <span className="sr">, {WORD[s.status]}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

interface ViewProps {
  flow: Flow;
  input: FlowInput;
  detail: Detail;
  acts: ReactNode;
  now: Date;
}

function TimelineView({ flow, input, detail, acts, now }: ViewProps) {
  const at = focusOf(flow);
  return (
    <ol className="wkf-tl" aria-label="Steps">
      {flow.steps.map((s, i) => {
        const sum = summaryOf(s.key, s.status, flow, input, now);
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
            <Dot status={s.status} />
            <span className="wkf-label">
              {s.label}
              <span className="sr">, {WORD[s.status]}</span>
            </span>
            {i === at ? (
              <div className="wkf-detail" key={flow.phase}>
                <Head d={detail} />
                {detail.lead}
                {detail.facts}
                {acts}
              </div>
            ) : (
              sum && <p className="wkf-sum">{sum}</p>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function CardView({ flow, detail, acts }: ViewProps) {
  return (
    <div className="wkf-card">
      <Track flow={flow} labels />
      <div className="wkf-card-main" key={flow.phase}>
        <div className="wkf-card-lead">
          <Head d={detail} />
          {detail.lead}
        </div>
        {(detail.facts || acts) && (
          <div className="wkf-card-side">
            {detail.facts}
            {acts}
          </div>
        )}
      </div>
    </div>
  );
}

function TilesView({ flow, input, detail, acts, now }: ViewProps) {
  const at = focusOf(flow);
  return (
    <ol className="wkf-tiles" aria-label="Steps">
      {flow.steps.map((s, i) => {
        const sum = summaryOf(s.key, s.status, flow, input, now);
        return (
          <li
            key={s.key}
            className="wkf-tile wkf-step"
            data-status={s.status}
            data-focus={i === at || undefined}
            style={{ "--i": i } as CSSProperties}
            aria-current={
              i === at && flow.phase !== "done" ? "step" : undefined
            }
          >
            <span className="wkf-tile-top">
              <Dot status={s.status} />
              <span className="wkf-label">
                {s.label}
                <span className="sr">, {WORD[s.status]}</span>
              </span>
            </span>
            {i === at ? (
              <div className="wkf-detail" key={flow.phase}>
                <Head d={detail} />
                {detail.lead}
                {detail.facts}
                {acts}
              </div>
            ) : (
              sum && <p className="wkf-sum">{sum}</p>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function InlineView({ flow, detail, acts }: ViewProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const more = !!detail.lead || !!detail.facts;
  return (
    <div className="wkf-inline">
      <div className="wkf-line">
        <Track flow={flow} labels={false} />
        <Head d={detail} />
        <span className="wkf-line-acts">
          {acts}
          {more && (
            <TipButton
              label={open ? "Hide details" : "Show details"}
              icon={<IconChevron open={open} />}
              className="wkf-more"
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
        </div>
      )}
    </div>
  );
}

function FlowView({
  layout,
  caption,
  ...props
}: ViewProps & { layout: Layout; caption?: ReactNode }) {
  return (
    <>
      {caption}
      <p className="sr" aria-live="polite">
        {SAID[props.flow.phase]}
      </p>
      {layout === "timeline" && <TimelineView {...props} />}
      {layout === "card" && <CardView {...props} />}
      {layout === "tiles" && <TilesView {...props} />}
      {layout === "inline" && <InlineView {...props} />}
    </>
  );
}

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
  choosing: boolean;
  wrongFile?: ReactNode;
}

export function Workflow({
  api,
  title: t,
  subtitle,
  onChoose,
  choosing,
  wrongFile,
}: Props) {
  const layout = useFlowLayout();
  const mode = useSeriesMode();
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
  const input = useInput(api, t, base, episode?.id);
  if (!input || (series && mode === "rows")) return null;
  const now = new Date();
  const flow = flowOf(input);
  const code = focus && episode ? codeOf(focus.season, episode.number) : "";
  const what = episode ? `${code} ${episode.name}` : t.title;
  const summary = series && mode === "summary";
  const shown = summary ? "inline" : layout;
  const detail = detailOf(
    flow,
    input,
    subtitle,
    now,
    shown === "timeline" || shown === "tiles",
  );
  const acts = actsOf(
    flow,
    choosing ? undefined : () => onChoose(episode?.id),
    wrongFile,
  );
  const caption = episode && (
    <p className="wkf-for">
      <span className="wkf-code">{code}</span>
      {episode.name}
    </p>
  );

  return (
    <section
      className="ts-sec wkf"
      data-phase={flow.phase}
      data-layout={shown}
      aria-label={`Progress of ${what}`}
    >
      {summary && <SeriesCounts title={t} />}
      <FlowView
        layout={shown}
        caption={caption}
        flow={flow}
        input={input}
        detail={detail}
        acts={acts}
        now={now}
      />
    </section>
  );
}

function SeriesCounts({ title: t }: { title: Title }) {
  const eps = t.seasons.filter((s) => s.number > 0).flatMap((s) => s.episodes);
  const n = (f: (e: Episode) => boolean) => eps.filter(f).length;
  const aired = n((e) => e.state !== "unaired");
  const counts: [number, string][] = [
    [n((e) => PENDING_EP.has(e.state)), "in progress"],
    [n((e) => e.state === "stalled"), "stalled"],
    [n((e) => e.monitored && e.state === "not_found"), "nothing found"],
    [n((e) => e.monitored && e.state === "wanted"), "waiting"],
  ];
  const parts = [
    `${n((e) => e.state === "downloaded")} of ${aired} aired in the library`,
    ...counts.filter(([k]) => k > 0).map(([k, w]) => `${k} ${w}`),
  ];
  return <p className="wkf-counts">{parts.join(" · ")}</p>;
}

const PENDING_EP = new Set(["searching", "caching", "downloading"]);
const QUIET_ROW = new Set(["downloaded", "unaired", "missing"]);

export function EpisodeTrack({
  api,
  title: t,
  episode: e,
}: {
  api: Api;
  title: Title;
  episode: Episode;
}) {
  const mode = useSeriesMode();
  const active = mode === "rows" && !QUIET_ROW.has(e.state) && e.monitored;
  const input = useInput(api, t, active ? episodeInput(t, e) : null, e.id);
  if (!active || !input) return null;
  return (
    <span
      className="wkf-track wkf-row-track"
      data-size="mini"
      aria-hidden="true"
    >
      {flowOf(input).steps.map((s, i) => (
        <span
          key={s.key}
          className="wkf-step"
          data-status={s.status}
          style={{ "--i": i } as CSSProperties}
        >
          <Dot status={s.status} />
        </span>
      ))}
    </span>
  );
}

export function EpisodeFlow({
  api,
  title: t,
  episode: e,
  season,
}: {
  api: Api;
  title: Title;
  episode: Episode;
  season: Season;
}) {
  const mode = useSeriesMode();
  const active = mode === "rows" && e.state !== "unaired";
  const input = useInput(api, t, active ? episodeInput(t, e) : null, e.id);
  if (!active || !input) return null;
  const now = new Date();
  const flow = flowOf(input);
  return (
    <div
      className="wkf wkf-in-row"
      data-phase={flow.phase}
      data-layout="inline"
      aria-label={`Progress of ${codeOf(season.number, e.number)} ${e.name}`}
      role="group"
    >
      <FlowView
        layout="inline"
        flow={flow}
        input={input}
        detail={detailOf(flow, input, undefined, now)}
        acts={null}
        now={now}
      />
    </div>
  );
}
