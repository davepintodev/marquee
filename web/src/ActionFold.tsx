import {
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { IconMore } from "./icons";
import { Tip } from "./Tip";
import { useEscape } from "./useEscape";
import { useHoldBack } from "./useHoldBack";

export function ActionFold({
  children,
  toggleRef,
}: {
  children: ReactNode | ((close: () => void) => ReactNode);
  toggleRef?: RefObject<HTMLButtonElement | null>;
}) {
  const panelId = useId();
  const root = useRef<HTMLDivElement>(null);
  const own = useRef<HTMLButtonElement>(null);
  const toggle = toggleRef ?? own;
  const [open, setOpen] = useState(false);

  const shut = () => {
    setOpen(false);
    toggle.current?.focus();
  };
  useEscape(open, shut);
  useHoldBack(open, shut);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (e.target instanceof Node && !root.current?.contains(e.target))
        setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  return (
    <div
      ref={root}
      className="ts-fold"
      data-open={open || undefined}
      onBlur={(e) => {
        if (
          open &&
          e.relatedTarget instanceof Node &&
          !root.current?.contains(e.relatedTarget)
        )
          setOpen(false);
      }}
    >
      <Tip text="More">
        <button
          ref={toggle}
          type="button"
          className="ts-act ts-quiet ts-fold-toggle"
          aria-label="More actions"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen((o) => !o)}
        >
          <IconMore />
        </button>
      </Tip>
      <div
        id={panelId}
        className="ts-fold-panel"
        onClick={(e) => {
          if (e.target instanceof Element && e.target.closest(".ts-act"))
            shut();
        }}
      >
        {typeof children === "function"
          ? children(() => setOpen(false))
          : children}
      </div>
    </div>
  );
}
