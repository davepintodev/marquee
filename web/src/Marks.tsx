// A file's or a release's source and formats as small marks of our own: text and plain glyphs, never a
// format's trademarked logo.
import type { ReactNode } from "react";
import type { MediaFile, Release } from "./api/types";
import { IconDisc, IconGlobe, IconTv } from "./icons";
import { Tip } from "./Tip";
import { QMark } from "./Wordmark";
import { tagWord } from "./words";
import "./marks.css";

interface Facts {
  resolution?: string;
  source?: string;
  tags?: string[];
  name?: string;
}

export interface Mark {
  word: string;
  kind: "res" | "source" | "format" | "codec";
  glyph?: ReactNode;
}

export const fileMarks = (f: MediaFile): Facts => ({
  resolution: f.resolution,
  source: f.quality,
  tags: f.tags,
  name: f.release,
});

export function splitQuality(quality: string) {
  const m = /^(.*?)-?(\d{3,4}p)$/.exec(quality);
  return m ? { res: m[2], src: m[1] } : { res: quality, src: "" };
}

export const releaseMarks = (r: Release): Facts => ({
  source: splitQuality(r.quality).src,
  tags: r.tags,
  name: r.name,
});

const SOURCES: [RegExp, string, ReactNode][] = [
  [/remux/i, "Remux", <IconDisc />],
  [/blu-?ray|bd-?rip|br-?rip/i, "BluRay", <IconDisc />],
  [/dvd/i, "DVD", <IconDisc />],
  [/web-?dl/i, "WEB-DL", <IconGlobe />],
  [/web-?rip/i, "WEBRip", <IconGlobe />],
  [/web/i, "WEB", <IconGlobe />],
  [/hdtv/i, "HDTV", <IconTv />],
];

const HDR = ["dv-p7", "dv", "hdr10+", "hdr10", "hdr"];
const AUDIO = ["truehd", "dts-x", "dts-hd", "dd+", "dts", "dd", "flac"];

export function marksOf({
  resolution,
  source,
  tags = [],
  name,
}: Facts): Mark[] {
  const marks: Mark[] = [];
  if (resolution) marks.push({ word: resolution, kind: "res" });
  if (source) {
    const known = SOURCES.find(([like]) => like.test(source));
    marks.push({
      word: known?.[1] ?? source,
      kind: "source",
      glyph: known?.[2],
    });
  }
  for (const t of HDR)
    if (tags.includes(t)) marks.push({ word: tagWord(t), kind: "format" });
  const atmos = tags.includes("dd+-atmos") || /\batmos\b/i.test(name ?? "");
  const codec = AUDIO.find((t) => tags.includes(t));
  // Plain "Atmos" is the kind most TVs play; TrueHD is named because many do not.
  const audio =
    codec === "truehd"
      ? `${tagWord(codec)}${atmos ? " Atmos" : ""}`
      : atmos
        ? "Atmos"
        : codec && tagWord(codec);
  if (audio) marks.push({ word: audio, kind: "format" });
  return marks;
}

export function Marks({ codec, ...facts }: Facts & { codec?: boolean }) {
  const marks = marksOf(facts);
  if (codec)
    for (const t of facts.tags ?? [])
      if (["av1", "hevc", "avc"].includes(t))
        marks.push({ word: tagWord(t), kind: "codec" });
  return (
    <span className="fmts">
      {marks.map((m) => (
        <span key={m.word} className="fmt" data-kind={m.kind}>
          {m.glyph}
          {m.word}
        </span>
      ))}
    </span>
  );
}

const PICK = "marquee’s pick";

// Where rows repeat, the Q alone stands for the words.
export function PickMark({ words = true }: { words?: boolean }) {
  if (words)
    return (
      <span className="pick">
        <QMark />
        {PICK}
      </span>
    );
  return (
    <Tip text={PICK} glyph>
      <span className="pick">
        <QMark />
      </span>
    </Tip>
  );
}
