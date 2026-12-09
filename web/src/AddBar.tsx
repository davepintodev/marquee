import { useRef, useState, type ReactNode, type RefObject } from "react";
import type { Api } from "./api/client";
import type { Profiles, Title, TitleSummary } from "./api/types";
import { ActionFold } from "./ActionFold";
import { AddMenu, addChoices, type AddChoice } from "./AddMenu";
import { Notice } from "./Notice";
import { ProfilePicker, defaultProfile } from "./ProfilePicker";

interface Props {
  api: Api;
  profiles: Profiles | null;
  title: TitleSummary;
  onChanged: (title: TitleSummary) => void;
  onToast: (text: string) => void;
  onAdded: (title: Title) => void;
  trailer?: ReactNode;
  more?: ReactNode;
  moreRef?: RefObject<HTMLButtonElement | null>;
}

export function AddBar({
  api,
  profiles,
  title,
  onChanged,
  onToast,
  onAdded,
  trailer,
  more,
  moreRef,
}: Props) {
  const working = useRef(false);
  const lastChoice = useRef<AddChoice>("all");
  const primary = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Left alone, the title is added without a profile and keeps following the default of its kind.
  const [chosen, setChosen] = useState<string | null>(null);
  const isSeries = title.kind === "series";

  const press = async (choice: AddChoice = "all") => {
    if (working.current) return;
    working.current = true;
    lastChoice.current = choice;
    setBusy(true);
    setError(null);
    try {
      // The menu's button unmounts when it closes; focus has to be somewhere that survives the add.
      primary.current?.focus();
      const added = await api.addTitle(title.kind, title.tmdbId, {
        monitor: isSeries ? (choice === "select" ? "none" : choice) : undefined,
        profile: chosen ?? undefined,
      });
      onChanged(added);
      onAdded(added);
      if (isSeries) {
        const said = addChoices.find((c) => c.value === choice)?.said;
        onToast(
          choice === "select"
            ? `Added “${title.title}”, nothing monitored yet. Tick what you want here.`
            : `Added “${title.title}”, ${said}.`,
        );
      } else {
        onToast(
          `Added “${title.title}”. marquee will keep looking until it has it.`,
        );
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      working.current = false;
      setBusy(false);
    }
  };

  return (
    <>
      {error && (
        <Notice
          tone="error"
          action={{
            label: "Try again",
            onClick: () => press(lastChoice.current),
          }}
        >
          {error}
        </Notice>
      )}
      <div className="ts-actions">
        <div className="add-split ts-act-primary">
          <button
            ref={primary}
            type="button"
            className="btn-primary ts-act"
            aria-disabled={busy}
            onClick={() => press()}
          >
            <span className="ts-act-label">Add</span>
          </button>
          {isSeries && <AddMenu busy={busy} onChoose={press} />}
        </div>
        {trailer}
        {(more || profiles) && (
          <ActionFold toggleRef={moreRef}>
            {more}
            {profiles && (
              <ProfilePicker
                profiles={profiles}
                value={chosen ?? defaultProfile(profiles, title.kind)}
                onChange={setChosen}
              />
            )}
          </ActionFold>
        )}
      </div>
    </>
  );
}
