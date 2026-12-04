import { useState } from "react";
import type { Api } from "./api/client";
import type { Title, TitleAbout } from "./api/types";
import { messageOf } from "./useTitleScreen";
import type { ToastRaise } from "./Toast";

interface Opts {
  api: Api;
  id: string;
  title: Title | null;
  about: TitleAbout | null;
  onClose: () => void;
  onToast: ToastRaise;
  onHidden: (id: string, hidden: boolean) => void;
}

// Marking leaves the page for Explore, where the title is already gone; the toast's Undo outlives the page.
export function useNotInterested({
  api,
  id,
  title,
  about,
  onClose,
  onToast,
  onHidden,
}: Opts) {
  const [marked, setMarked] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = title?.title ?? "";

  const unmark = async (quiet: boolean): Promise<boolean> => {
    try {
      await api.unmarkNotInterested(id);
    } catch (e) {
      if (quiet) onToast(messageOf(e), { kind: "error" });
      else setError(messageOf(e));
      return false;
    }
    setMarked(false);
    onHidden(id, false);
    if (!quiet) onToast(`“${name}” is back on Explore.`);
    return true;
  };

  const mark = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await api.markNotInterested(id);
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
      return;
    }
    setBusy(false);
    setMarked(true);
    onHidden(id, true);
    onToast(`Not interested in “${name}”. It is off Explore.`, {
      kind: "ok",
      action: { label: "Undo", onClick: () => void unmark(true) },
    });
    onClose();
  };

  const offered = title !== null && !title.inLibrary && about !== null;
  return {
    offered,
    hidden: offered && (marked ?? about?.notInterested ?? false),
    busy,
    error,
    mark,
    undo: () => void unmark(false),
  };
}
