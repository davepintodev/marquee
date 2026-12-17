import {
  DndContext,
  DragOverlay,
  MouseSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  rectSortingStrategy,
  useSortable as useDndSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type HTMLAttributes,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useEscape } from "./useEscape";

type Register = (item: string, element: HTMLElement | null) => void;
const SortNodes = createContext<Register | null>(null);

interface Options {
  items: string[];
  onChange: (items: string[]) => void;
  announce: (message: string) => void;
  noun: string;
}

const EARLIER = new Set(["ArrowUp", "ArrowLeft"]);
const LATER = new Set(["ArrowDown", "ArrowRight"]);

// A press on a control inside a row (a switch, a remove button) works that control and never lifts the row.
const blocked = (t: EventTarget | null) =>
  t instanceof Element &&
  t.closest("input, select, textarea, a, [data-no-drag]") !== null;

class RowMouse extends MouseSensor {
  static activators = [
    {
      eventName: "onMouseDown" as const,
      handler: ({ nativeEvent: e }: { nativeEvent: MouseEvent }) =>
        e.button === 0 && !blocked(e.target),
    },
  ];
}

class RowTouch extends TouchSensor {
  static activators = [
    {
      eventName: "onTouchStart" as const,
      handler: ({ nativeEvent: e }: { nativeEvent: TouchEvent }) =>
        e.touches.length === 1 && !blocked(e.target),
    },
  ];
}

const reduced = () =>
  window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

const silent = {
  onDragStart: () => undefined,
  onDragOver: () => undefined,
  onDragMove: () => undefined,
  onDragEnd: () => undefined,
  onDragCancel: () => undefined,
};

// Rows reorder by pointer or touch through dnd-kit (a few px of movement, or a short press on touch, lifts a row;
// Esc, a lost window or a hidden tab puts it back) and by the arrow keys on a row's handle.
export function useSortable({ items, onChange, announce, noun }: Options) {
  const [active, setActive] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const handles = useRef(new Map<string, HTMLElement>());
  const nodes = useRef(new Map<string, HTMLElement>());
  const rects = useRef(
    new Map<
      string,
      { left: number; top: number; right: number; bottom: number }
    >(),
  );
  const anchor = useRef<HTMLElement | null>(null);
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const stopPointer = useRef<(() => void) | null>(null);
  const register = useCallback<Register>((item, element) => {
    if (element) nodes.current.set(item, element);
    else nodes.current.delete(item);
  }, []);
  const latest = useRef(items);
  const refocus = useRef<string | null>(null);
  useEffect(() => {
    latest.current = items;
  });
  useEffect(() => () => stopPointer.current?.(), []);
  useEffect(() => {
    const item = refocus.current;
    if (!item) return;
    refocus.current = null;
    const h = handles.current.get(item);
    if (h && document.activeElement !== h) h.focus();
  });

  const sensors = useSensors(
    useSensor(RowMouse, { activationConstraint: { distance: 5 } }),
    useSensor(RowTouch, { activationConstraint: { delay: 200, tolerance: 8 } }),
  );

  // dnd-kit cancels on Esc itself; this layer only keeps that Esc from also closing the page.
  useEscape(active !== null, () => undefined);
  useEffect(() => {
    if (active === null) return;
    const cancel = () =>
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", code: "Escape" }),
      );
    window.addEventListener("blur", cancel);
    return () => window.removeEventListener("blur", cancel);
  }, [active]);

  const said = (item: string) =>
    announce(
      `${item} moved to ${noun} ${latest.current.indexOf(item) + 1} of ${latest.current.length}.`,
    );

  const moveTo = (item: string, to: number) => {
    const list = latest.current;
    const from = list.indexOf(item);
    if (from < 0 || to < 0 || to >= list.length || to === from) return false;
    const next = arrayMove(list, from, to);
    latest.current = next;
    onChange(next);
    return true;
  };

  const step = (item: string, key: string) => {
    const at = latest.current.indexOf(item);
    let to: number;
    if (EARLIER.has(key)) to = at - 1;
    else if (LATER.has(key)) to = at + 1;
    else if (key === "Home") to = 0;
    else if (key === "End") to = latest.current.length - 1;
    else return false;
    if (moveTo(item, to)) {
      refocus.current = item;
      said(item);
    }
    return true;
  };

  const handle = (item: string) => ({
    ref: (el: HTMLElement | null) => {
      if (el) handles.current.set(item, el);
      else handles.current.delete(item);
    },
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey) return;
      if (!step(item, e.key)) return;
      e.preventDefault();
      e.stopPropagation();
    },
  });

  const rowKeys = (item: string) => (e: React.KeyboardEvent) => {
    if (!e.altKey || !(EARLIER.has(e.key) || LATER.has(e.key))) return;
    if (step(item, e.key)) e.preventDefault();
  };

  const stop = () => {
    stopPointer.current?.();
    stopPointer.current = null;
  };
  const targetAt = (x: number, y: number) => {
    let nearest: string | null = null;
    let nearestD = Number.POSITIVE_INFINITY;
    for (const [id, r] of rects.current) {
      const dx = Math.max(r.left - x, 0, x - r.right);
      const dy = Math.max(r.top - y, 0, y - r.bottom);
      const d = dx * dx + dy * dy;
      if (d === 0) return id;
      if (d < nearestD) {
        nearestD = d;
        nearest = id;
      }
    }
    return nearest;
  };
  const start = (e: DragStartEvent) => {
    stop();
    rects.current.clear();
    const base = nodes.current.values().next().value?.parentElement ?? null;
    anchor.current = base;
    if (base) {
      const box = base.getBoundingClientRect();
      const originX = box.left - base.scrollLeft;
      const originY = box.top - base.scrollTop;
      for (const [id, el] of nodes.current) {
        const r = el.getBoundingClientRect();
        rects.current.set(id, {
          left: r.left - originX,
          right: r.right - originX,
          top: r.top - originY,
          bottom: r.bottom - originY,
        });
      }
    }
    pointer.current = null;
    const watch = (ev: PointerEvent) => {
      pointer.current = { x: ev.clientX, y: ev.clientY };
    };
    window.addEventListener("pointermove", watch, true);
    stopPointer.current = () =>
      window.removeEventListener("pointermove", watch, true);
    setActive(String(e.active.id));
    setOver(null);
  };
  const move = (e: DragOverEvent) => setOver(e.over ? String(e.over.id) : null);
  // dnd-kit reads its last rendered over on release; a fast release can beat
  // that render, so the release point itself picks the row.
  const end = (e: DragEndEvent) => {
    setActive(null);
    setOver(null);
    stop();
    const item = String(e.active.id);
    const at = pointer.current;
    pointer.current = null;
    const base = anchor.current;
    anchor.current = null;
    const target =
      at && base
        ? (() => {
            const box = base.getBoundingClientRect();
            return targetAt(
              at.x - box.left + base.scrollLeft,
              at.y - box.top + base.scrollTop,
            );
          })()
        : e.over
          ? String(e.over.id)
          : null;
    rects.current.clear();
    if (!target || target === item) return;
    if (moveTo(item, latest.current.indexOf(target))) said(item);
  };
  const cancel = () => {
    setActive(null);
    setOver(null);
    stop();
    pointer.current = null;
    anchor.current = null;
    rects.current.clear();
  };
  const preview =
    active !== null && over !== null
      ? arrayMove(items, items.indexOf(active), items.indexOf(over))
      : items;
  const rankOf = (item: string) => preview.indexOf(item) + 1;

  return {
    items,
    active,
    sensors,
    register,
    handle,
    rowKeys,
    start,
    move,
    end,
    cancel,
    rankOf,
  };
}

type Sort = ReturnType<typeof useSortable>;

export function SortArea({
  sort,
  wrap,
  overlay,
  children,
}: {
  sort: Sort;
  wrap?: boolean;
  overlay: (item: string) => ReactNode;
  children: ReactNode;
}) {
  return (
    <DndContext
      sensors={sort.sensors}
      collisionDetection={closestCenter}
      onDragStart={sort.start}
      onDragOver={sort.move}
      onDragEnd={sort.end}
      onDragCancel={sort.cancel}
      accessibility={{
        announcements: silent,
        screenReaderInstructions: { draggable: "" },
      }}
    >
      <SortNodes.Provider value={sort.register}>
        <SortableContext
          items={sort.items}
          strategy={wrap ? rectSortingStrategy : verticalListSortingStrategy}
        >
          {children}
        </SortableContext>
      </SortNodes.Provider>
      {createPortal(
        <DragOverlay
          dropAnimation={
            reduced()
              ? null
              : { duration: 180, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" }
          }
        >
          {sort.active !== null ? (
            <div aria-hidden="true" inert>
              {overlay(sort.active)}
            </div>
          ) : null}
        </DragOverlay>,
        document.body,
      )}
    </DndContext>
  );
}

export function SortItem({
  id,
  children,
  style,
  ...rest
}: { id: string; children?: ReactNode } & HTMLAttributes<HTMLLIElement>) {
  const { setNodeRef, listeners, isDragging, transform, transition } =
    useDndSortable({ id });
  const register = useContext(SortNodes);
  const setRef = useCallback(
    (el: HTMLLIElement | null) => {
      setNodeRef(el);
      register?.(id, el);
    },
    [setNodeRef, register, id],
  );
  return (
    <li
      ref={setRef}
      {...rest}
      {...listeners}
      data-dragging={isDragging || undefined}
      style={{
        ...style,
        transform: CSS.Translate.toString(transform),
        transition,
      }}
    >
      {children}
    </li>
  );
}
