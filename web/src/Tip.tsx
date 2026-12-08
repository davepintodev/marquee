import {
  cloneElement,
  type MouseEvent,
  type PointerEvent,
  type ReactElement,
  type RefObject,
  type SyntheticEvent,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { tipControl } from "./tipControl";
import { place } from "./tipPlace";
import { useEscape } from "./useEscape";
import "./tip.css";

type Handlers = Record<string, ((e: never) => void) | undefined>;

interface Props {
  text: string | undefined;
  // Shown before the text but left out of the description, for a control already named by it.
  lead?: string;
  // The text says more than the control's name, so it describes the control instead of naming it.
  detail?: boolean;
  // Nothing happens on a tap but the tip itself.
  glyph?: boolean;
  // The control a glyph sits in: keyboard focus there shows the glyph's tip.
  host?: RefObject<HTMLElement | null>;
  children: ReactElement<Record<string, unknown>>;
}

export function Tip({
  text,
  lead,
  detail,
  glyph = false,
  host,
  children,
}: Props) {
  const id = useId();
  const [own, setOwn] = useState<Element | null>(null);
  const [anchor, setAnchor] = useState<Element | null>(null);
  const [tip] = useState(() => tipControl(setAnchor));
  const shown = !!text && anchor !== null;
  const pill = useRef<HTMLSpanElement>(null);

  useEscape(shown, tip.close);
  useEffect(() => tip.dispose, [tip]);
  useEffect(() => {
    if (!text) tip.close();
  }, [text, tip]);

  useEffect(() => {
    const el = host?.current;
    if (!el || !text) return;
    const focus = (e: FocusEvent) => own && tip.focus(e, own);
    el.addEventListener("focus", focus);
    el.addEventListener("blur", tip.close);
    return () => {
      el.removeEventListener("focus", focus);
      el.removeEventListener("blur", tip.close);
    };
  }, [host, own, text, tip]);

  useLayoutEffect(() => {
    const el = pill.current;
    if (!shown || !el) return;
    const move = () => {
      const at = place(
        anchor.getBoundingClientRect(),
        { width: el.offsetWidth, height: el.offsetHeight },
        {
          width: document.documentElement.clientWidth,
          height: window.innerHeight,
        },
      );
      el.style.left = `${at.left}px`;
      el.style.top = `${at.top}px`;
      el.dataset.side = at.side;
    };
    move();
    window.addEventListener("scroll", move, true);
    window.addEventListener("resize", move);
    return () => {
      window.removeEventListener("scroll", move, true);
      window.removeEventListener("resize", move);
    };
  }, [shown, anchor, text, lead]);

  useEffect(() => {
    if (!shown) return;
    const away = (e: globalThis.PointerEvent) => {
      const t = e.target as Node;
      if (!anchor.contains(t) && !pill.current?.contains(t)) tip.close();
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [tip, shown, anchor]);

  const child = children.props as Handlers & Record<string, unknown>;
  const also =
    <E extends SyntheticEvent>(name: string, then: (e: E) => void) =>
    (e: E) => {
      child[name]?.(e as never);
      then(e);
    };
  const handlers = {
    "data-tipped": true,
    onPointerEnter: also("onPointerEnter", tip.pointerEnter),
    onPointerLeave: also("onPointerLeave", tip.pointerLeave),
    onPointerDown: also("onPointerDown", (e: PointerEvent) =>
      tip.pointerDown(e, glyph),
    ),
    onPointerMove: also("onPointerMove", tip.pointerMove),
    onPointerUp: also("onPointerUp", tip.released),
    onPointerCancel: also("onPointerCancel", tip.released),
    onContextMenu: also("onContextMenu", tip.contextMenu),
    onClickCapture: (e: MouseEvent) => {
      if (!tip.click(e, glyph, !!host)) child.onClickCapture?.(e as never);
    },
    onFocus: also("onFocus", tip.focus),
    onBlur: also("onBlur", tip.close),
    onKeyDown: also("onKeyDown", tip.keyDown),
  };

  const describedBy = [child["aria-describedby"], detail ? id : null]
    .filter(Boolean)
    .join(" ");

  return (
    <>
      {text
        ? cloneElement(children, {
            ...handlers,
            ...(host ? { ref: setOwn } : {}),
            "aria-label":
              child["aria-label"] ?? (detail || host ? undefined : text),
            "aria-describedby": describedBy || undefined,
          })
        : children}
      {text &&
        (detail || shown) &&
        createPortal(
          <span
            ref={pill}
            className="tip"
            role={detail ? "tooltip" : undefined}
            aria-hidden={detail ? undefined : true}
            hidden={!shown}
            onPointerEnter={tip.stay}
            onPointerLeave={tip.leaveSoon}
            // A portal still bubbles to the control's ancestors, and a tap on the words must not press them.
            onClick={(e) => e.stopPropagation()}
          >
            {lead && <span aria-hidden="true">{lead} · </span>}
            <span id={detail ? id : undefined}>{text}</span>
          </span>,
          document.body,
        )}
    </>
  );
}
