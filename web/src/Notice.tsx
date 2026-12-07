import type { ReactNode } from "react";
import { Alert } from "./Alert";
import "./notice.css";

export interface NoticeAction {
  label: string;
  onClick: () => void;
}

export type Tone = "error" | "warn" | "info" | "quiet";

interface Props {
  tone: Tone;
  action?: NoticeAction;
  children: ReactNode;
}

export function Notice({ tone, action, children }: Props) {
  const Message = tone === "error" ? Alert : "p";
  return (
    <div className="notice" data-tone={tone}>
      <i aria-hidden="true" />
      <Message>{children}</Message>
      {action && (
        <button
          type="button"
          className="link-btn notice-act"
          onClick={action.onClick}
        >
          {action.label}
        </button>
      )}
    </div>
  );
}
