import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { canTakeFocus, focusScreen } from "./focus";
import type { NoticeAction } from "./Notice";
import "./toast.css";

export interface ToastMsg {
  n: number;
  text: string;
  kind: "ok" | "info" | "warn" | "error";
  action?: NoticeAction;
}

export type ToastRaise = (
  text: string,
  more?: Pick<ToastMsg, "kind" | "action">,
) => void;

const OK_MS = 5000;
const LONG_MS = 8000;
const LEAVE_MS = 180;

function ToastItem({
  toast: t,
  onDismiss,
}: {
  toast: ToastMsg;
  onDismiss: () => void;
}) {
  const [pointer, setPointer] = useState(false);
  const [focus, setFocus] = useState(false);
  const held = pointer || focus;
  const [leaving, setLeaving] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const raisedBy = useRef<Element | null>(null);
  const cameFrom = useRef<Element | null>(null);

  // A passive effect: the control that raised the toast has already handed focus on to its replacement by now.
  useEffect(() => {
    raisedBy.current = document.activeElement;
  }, []);

  const giveFocusBack = () => {
    if (!box.current?.contains(document.activeElement)) return;
    const back = [raisedBy.current, cameFrom.current].find(
      (el): el is HTMLElement => canTakeFocus(el) && !box.current?.contains(el),
    );
    if (back) back.focus({ preventScroll: true });
    else focusScreen();
  };
  const latestGiveBack = useRef(giveFocusBack);
  useEffect(() => {
    latestGiveBack.current = giveFocusBack;
  });
  // A newer toast replaces this one even while it holds focus.
  useLayoutEffect(() => () => latestGiveBack.current(), []);

  const dismiss = () => {
    giveFocusBack();
    setLeaving(true);
  };

  useEffect(() => {
    if (held) return;
    const timer = setTimeout(
      () => setLeaving(true),
      t.kind === "error" || t.kind === "warn" ? LONG_MS : OK_MS,
    );
    return () => clearTimeout(timer);
  }, [t.kind, held]);

  useEffect(() => {
    if (!leaving) return;
    const timer = setTimeout(onDismiss, LEAVE_MS);
    return () => clearTimeout(timer);
  }, [leaving, onDismiss]);

  return (
    <div
      ref={box}
      className="toast"
      data-kind={t.kind}
      data-leaving={leaving || undefined}
      onPointerEnter={() => setPointer(true)}
      onPointerLeave={() => setPointer(false)}
      onFocus={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget))
          cameFrom.current = e.relatedTarget;
        setFocus(true);
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setFocus(false);
      }}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        dismiss();
      }}
    >
      <span className="toast-text">{t.text}</span>
      {t.action && (
        <button
          type="button"
          className="link-btn toast-act"
          onClick={() => {
            t.action?.onClick();
            dismiss();
          }}
        >
          {t.action.label}
        </button>
      )}
      <button
        type="button"
        className="toast-x"
        aria-label="Dismiss"
        title="Dismiss"
        onClick={dismiss}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M7 7l10 10M17 7L7 17" />
        </svg>
      </button>
    </div>
  );
}

export function Toaster({
  toast,
  onDismiss,
}: {
  toast: ToastMsg | null;
  onDismiss: () => void;
}) {
  const item = toast && (
    <ToastItem key={toast.n} toast={toast} onDismiss={onDismiss} />
  );
  // Both regions stay in the document: one that arrives together with its text may never be announced.
  return (
    <div className="toast-dock">
      <div className="toast-live" role="status">
        {toast?.kind !== "error" && item}
      </div>
      <div className="toast-live" role="alert">
        {toast?.kind === "error" && item}
      </div>
    </div>
  );
}
