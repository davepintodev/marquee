// A movie is a list of one file and a season a list of many; releases unfold inside the row.
import { type ReactNode, useState } from "react";
import { IconChevron } from "./icons";
import { fileMarks, Marks, marksOf, PickMark } from "./Marks";
import {
  Bar,
  dateOf,
  Empty,
  FileNames,
  Flight,
  Glyph,
  headOf,
  inFlight,
  type FileProps,
  Monitor,
  nameOf,
  Releases,
  SearchNow,
  SeasonNav,
  shown,
  type Slot,
  slotsOf,
  spokenOf,
  SubsGlyph,
  waitingOf,
  Wrong,
} from "./FileParts";
import { seasonName } from "./episodes";
import { useFlow } from "./Workflow";
import { ago, bytesOf } from "./words";

export function FileRows(p: FileProps) {
  const movie = p.title.kind === "movie";
  const slots = shown(p, slotsOf(p));
  return (
    <section
      className="ts-sec fr"
      data-kind={p.title.kind}
      aria-label={movie ? "File" : "Episodes"}
    >
      {!movie && <SeasonNav p={p} />}
      <ul
        className="fr-rows"
        aria-label={
          !movie && p.season
            ? `${seasonName(p.season.number)} episodes`
            : undefined
        }
      >
        {slots.map((s) => (
          <Row key={s.id} p={p} slot={s} />
        ))}
      </ul>
      <Empty p={p} slots={slots} />
    </section>
  );
}

function Row({ p, slot }: { p: FileProps; slot: Slot }) {
  const live = useFlow(p.api, p.title, slot.episode, p.paused);
  const dl = live.input.download;
  const s = dl && inFlight(slot) ? { ...slot, percent: dl.percent } : slot;
  const e = s.episode;
  const open = p.open === s.id;
  const can = s.state !== "unaired";
  const head = headOf(s, p.paused);
  const panel = `fr-panel-${s.id || "movie"}`;
  // Once the releases have been asked for, their order is the newer word on which one is picked.
  const [ranked, setRanked] = useState<string | null>(null);
  const file = s.file;
  const pick =
    head === null &&
    !!file &&
    (ranked === null ? file.pick : ranked === file.release);
  const size = file && bytesOf(file.sizeBytes);

  const lead = e ? (
    <>
      <span className="fr-n">{String(e.number).padStart(2, "0")}</span>
      {e.name}
    </>
  ) : (
    (head ??
    (file && marksOf(fileMarks(file)).length > 0 ? (
      <Marks {...fileMarks(file)} />
    ) : (
      "On disk"
    )))
  );
  let second: ReactNode = null;
  if (head === null && file)
    second = e ? (
      <>
        <Marks {...fileMarks(file)} />
        <span className="fr-size">
          {size}
          {pick && <PickMark words={false} />}
        </span>
      </>
    ) : (
      <>
        <span>
          {size}
          {file.importedAt && ` · added ${ago(file.importedAt)}`}
        </span>
        {pick && <PickMark />}
      </>
    );
  else if (head !== null) {
    const waiting = waitingOf(s);
    if (!e) second = waiting;
    else if (s.state === "wanted" && s.monitored && !s.wouldGrab)
      second = dateOf(s);
    else
      second =
        s.state === "stalled" ? `${head} · ${waiting!.toLowerCase()}` : head;
  }
  const said = [
    nameOf(p, s),
    head ?? (file ? spokenOf(file) : "on disk"),
    ...(pick ? ["marquee’s pick"] : []),
  ].join(", ");

  return (
    <li
      className="fr-item"
      data-open={open}
      data-state={s.state}
      data-off={!s.monitored}
      data-slot={s.id}
    >
      <div className="fr-row">
        <button
          type="button"
          className="fr-main"
          data-ep={s.id}
          aria-expanded={can ? open : undefined}
          aria-controls={open ? panel : undefined}
          aria-disabled={!can}
          aria-label={`${said}${can ? ". Releases" : ""}`}
          onClick={() =>
            can && (open && !p.closing ? p.onClose() : p.onOpen(s.id))
          }
        >
          <Glyph slot={s} paused={p.paused} />
          <span className="fr-text">
            <b>{lead}</b>
            {second && <small>{second}</small>}
          </span>
          {can && (
            <span className="fr-chev">
              <IconChevron open={open && !p.closing} />
            </span>
          )}
        </button>
        <span className="fr-end">
          <SubsGlyph file={s.sub} />
          <SearchNow p={p} slot={s} />
          <Monitor p={p} slot={s} />
        </span>
      </div>
      {inFlight(s) && (
        <div className="fr-strip">
          <Bar slot={s} paused={p.paused} />
          <Flight p={p} slot={s} live={live} />
        </div>
      )}
      {open && (
        <div className="fr-fold" data-closing={p.closing} id={panel}>
          <div className="fr-fold-clip">
            <div className="fr-panel">
              <FileNames file={s.file} sub={s.sub} />
              <Releases p={p} slot={s} onRanked={setRanked} />
              <Wrong p={p} slot={s} />
            </div>
          </div>
        </div>
      )}
    </li>
  );
}
