import type { CSSProperties } from "react";
import { IconAlert, IconCheck, IconCloud } from "./icons";
import "./dot.css";

export type Shape =
  "ring" | "check" | "core" | "alert" | "dashed" | "arc" | "fill" | "cloud";

export function Dot({ shape, percent }: { shape: Shape; percent?: number }) {
  return (
    <span
      className="state-dot"
      data-shape={shape}
      style={
        percent === undefined
          ? undefined
          : ({ "--p": Math.min(100, Math.max(0, percent)) } as CSSProperties)
      }
      aria-hidden="true"
    >
      {shape === "check" && <IconCheck />}
      {shape === "alert" && <IconAlert />}
      {shape === "cloud" && <IconCloud />}
    </span>
  );
}
