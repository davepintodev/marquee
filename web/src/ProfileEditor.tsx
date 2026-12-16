import { useEffect, useId, useRef, useState } from "react";
import { ApiError, ProfileRefused, type Api } from "./api/client";
import type { Profile, ProfileFields, Profiles } from "./api/types";
import { IconButton, IconPlus } from "./icons";
import { ChipField } from "./ChipField";
import { LANGUAGES, TAGS } from "./profileOptions";
import { QualityList } from "./QualityList";
import { hrefOf, type ProfileTarget } from "./route";
import { Say, Sk } from "./Skeleton";
import { ErrorState } from "./State";
import { Alert } from "./Alert";
import type { ToastRaise } from "./Toast";
import { useEscape } from "./useEscape";
import type { ProfileList as List } from "./useProfiles";
import "./profile-editor.css";
import { failed } from "./failure";

interface Draft {
  name: string;
  qualities: string[];
  reject: string[];
  prefer: string[];
  minMb: string;
  maxMb: string;
  audio: string[];
  subs: string[];
  upscaled: boolean;
  regraded: boolean;
}

const EMPTY: Draft = {
  name: "",
  qualities: [],
  reject: [],
  prefer: [],
  minMb: "",
  maxMb: "",
  audio: [],
  subs: [],
  upscaled: true,
  regraded: false,
};

const sizeText = (mb: number) => (mb === 0 ? "" : String(mb));

const toDraft = (p: Profile): Draft => ({
  name: p.name,
  qualities: p.qualities,
  reject: p.reject,
  prefer: p.prefer,
  minMb: sizeText(p.sizeLimits.minMb),
  maxMb: sizeText(p.sizeLimits.maxMb),
  audio: p.audioLanguages,
  subs: p.subtitleLanguages,
  upscaled: p.rejectUpscaled,
  regraded: p.rejectRegraded,
});

const sameDraft = (a: Draft, b: Draft) =>
  JSON.stringify(a) === JSON.stringify(b);

function whole(text: string) {
  const t = text.trim();
  if (t === "") return 0;
  return /^\d+$/.test(t) ? Number(t) : null;
}

const SIZE_WORDS = "Enter a whole number of megabytes, or leave it empty";

const sentence = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

const SOURCE_WORD = {
  saved: "Saved",
  file: "Config file",
  default: "Built in",
} as const;

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

const usedBy = (p: Profile) =>
  p.titles === 0
    ? "Not used"
    : `Used by ${plural(p.titles, "title", "titles")}`;

function defaultOf(p: Profiles, name: string) {
  const movies = p.defaultMovieProfile === name;
  const series = p.defaultSeriesProfile === name;
  if (movies && series) return "movies and series";
  if (movies) return "movies";
  if (series) return "series";
  return "";
}

// A new profile starts as a copy of the movies' default, so its first edits are tweaks, not a form filled from nothing.
function startOf(p: Profiles) {
  return (
    p.profiles.find((x) => x.name === p.defaultMovieProfile) ?? p.profiles[0]
  );
}

const copyOf = (p: Profile | undefined): Draft =>
  p ? { ...toDraft(p), name: "" } : EMPTY;

function deleteReason(p: Profile, all: Profiles) {
  const why: string[] = [];
  if (p.titles > 0) why.push(`used by ${plural(p.titles, "title", "titles")}`);
  const kind = defaultOf(all, p.name);
  if (kind) why.push(`the default for ${kind}`);
  if (why.length > 0)
    return `${sentence(why.join(" and "))}, so it can’t be deleted.`;
  if (p.source === "file")
    return "It comes from the config file, so it can’t be deleted here.";
  if (p.source === "default") return "Built-in profiles can’t be deleted.";
  return "";
}

const TAG_OPTIONS = TAGS.map((value) => ({ value }));

const KEYS = [
  "name",
  "qualities",
  "reject",
  "prefer",
  "sizeLimits",
  "sizeLimits.minMb",
  "sizeLimits.maxMb",
  "audioLanguages",
  "subtitleLanguages",
  "rejectUpscaled",
  "rejectRegraded",
];

function Loading({ list, onReload }: { list: List; onReload: () => void }) {
  if (list.status === "loading")
    return (
      <div aria-busy="true">
        <Say>Loading profiles</Say>
        <div aria-hidden="true">
          <Sk shape="row" />
          <Sk shape="row" />
        </div>
      </div>
    );
  if (list.status === "error")
    return (
      <ErrorState fit="page" action={{ label: "Try again", onClick: onReload }}>
        {list.message}
      </ErrorState>
    );
  return null;
}

export function ProfileList({
  list,
  focus,
  onOpen,
  onReload,
}: {
  list: List;
  focus: string | null;
  onOpen: (target: ProfileTarget) => void;
  onReload: () => void;
}) {
  const headId = useId();
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    if (focus === null || list.status !== "ok") return;
    const want =
      focus === ""
        ? box.current?.querySelector<HTMLElement>(".pe-new")
        : [
            ...(box.current?.querySelectorAll<HTMLElement>("[data-profile]") ??
              []),
          ].find((el) => el.dataset.profile === focus);
    want?.focus();
  }, [focus, list.status]);
  const profiles = list.status === "ok" ? list.profiles : null;
  return (
    <section ref={box} className="pe" aria-labelledby={headId}>
      <div className="pe-list-head">
        <h3 id={headId} className="sg-group-name">
          Quality profiles
        </h3>
        {profiles && (
          <IconButton
            quiet
            label="New profile"
            className="pe-new"
            onClick={() => onOpen({ kind: "new" })}
          >
            <IconPlus />
          </IconButton>
        )}
      </div>
      <Loading list={list} onReload={onReload} />
      {profiles && (
        <ul className="sg-rows">
          {profiles.profiles.map((p) => {
            const kind = defaultOf(profiles, p.name);
            const target = { kind: "edit", name: p.name } as const;
            const rowId = `${headId}-${p.name}`;
            return (
              <li key={p.name} className="pe-row">
                <a
                  className="pe-row-link"
                  aria-labelledby={`${rowId}-n`}
                  aria-describedby={`${rowId}-m`}
                  href={hrefOf({ name: "settings", profile: target })}
                  data-profile={p.name}
                  onClick={(e) => {
                    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey)
                      return;
                    e.preventDefault();
                    onOpen(target);
                  }}
                >
                  <span id={`${rowId}-n`} className="pe-row-name">
                    {p.name}
                  </span>
                  <span id={`${rowId}-m`} className="pe-row-meta">
                    <span>{usedBy(p)}</span>
                    {kind && <span>Default for {kind}</span>}
                    <span className="sg-src">{SOURCE_WORD[p.source]}</span>
                  </span>
                  <svg
                    className="pe-row-go"
                    viewBox="0 0 24 24"
                    aria-hidden="true"
                  >
                    <path d="M9 6l6 6-6 6" />
                  </svg>
                </a>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

interface PageProps {
  api: Api;
  list: List;
  target: ProfileTarget;
  labelledBy: string;
  paused: boolean;
  onProfiles: (p: Profiles) => void;
  onReload: () => void;
  onToast: ToastRaise;
  onDirty: (dirty: boolean) => void;
  onSaved: (name: string) => void;
  onDeleted: () => void;
  onBack: () => void;
  onCancel: () => void;
  onAsk: (then: () => void) => void;
}

export function ProfilePage({
  api,
  list,
  target,
  labelledBy,
  paused,
  onProfiles,
  onReload,
  onToast,
  onDirty,
  onSaved,
  onDeleted,
  onBack,
  onCancel,
  onAsk,
}: PageProps) {
  const id = useId();
  const profiles = list.status === "ok" ? list.profiles : null;
  const current =
    target.kind === "edit"
      ? (profiles?.profiles.find((p) => p.name === target.name) ?? null)
      : null;
  const [base, setBase] = useState<Draft | null>(() =>
    target.kind === "new"
      ? profiles && copyOf(startOf(profiles))
      : current && toDraft(current),
  );
  const [start, setStart] = useState(() =>
    profiles ? (startOf(profiles)?.name ?? "") : "",
  );
  const [draft, setDraft] = useState<Draft | null>(base);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState<"save" | "delete" | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [said, setSaid] = useState("");
  const root = useRef<HTMLElement>(null);
  const nameField = useRef<HTMLInputElement>(null);
  const deleteButton = useRef<HTMLButtonElement>(null);
  const lock = useRef(false);
  const settle = useRef<"open" | "invalid" | null>("open");

  if (base === null && (current || (target.kind === "new" && profiles))) {
    const from = current ?? startOf(profiles!);
    const d = current ? toDraft(current) : copyOf(from);
    setBase(d);
    setDraft(d);
    setStart(from?.name ?? "");
  }

  const dirty = draft !== null && base !== null && !sameDraft(draft, base);
  useEffect(() => {
    onDirty(dirty);
  }, [dirty, onDirty]);
  useEffect(() => () => onDirty(false), [onDirty]);

  useEffect(() => {
    if (!settle.current || draft === null) return;
    const what = settle.current;
    settle.current = null;
    if (what === "invalid")
      root.current
        ?.querySelector<HTMLElement>('[aria-invalid="true"]')
        ?.focus();
    else if (target.kind === "new") nameField.current?.focus();
    else root.current?.focus({ preventScroll: true });
  });

  const keepIt = () => {
    setConfirming(false);
    requestAnimationFrame(() => deleteButton.current?.focus());
  };
  useEscape(confirming && !paused, keepIt);

  if (list.status !== "ok") return <Loading list={list} onReload={onReload} />;
  if (draft === null || base === null)
    return (
      <ErrorState
        fit="page"
        action={{ label: "Back to profiles", onClick: onBack }}
      >
        {`There is no profile named “${target.kind === "edit" ? target.name : ""}”.`}
      </ErrorState>
    );

  const set = (over: Partial<Draft>, keys: string[] = []) => {
    setDraft((d) => (d ? { ...d, ...over } : d));
    if (keys.length > 0)
      setErrors((all) => {
        const rest = { ...all };
        keys.forEach((k) => delete rest[k]);
        return rest;
      });
  };

  const discard = () => {
    setDraft(base);
    setErrors({});
    setFormError("");
    setSaid("Changes discarded.");
    root.current?.focus({ preventScroll: true });
  };

  async function save() {
    if (lock.current || !draft) return;
    if (creating && draft.name.trim() === "") {
      setErrors({ name: "Give it a name." });
      nameField.current?.setAttribute("data-shake", "");
      settle.current = "invalid";
      return;
    }
    const min = whole(draft.minMb);
    const max = whole(draft.maxMb);
    const local: Record<string, string> = {};
    if (min === null) local["sizeLimits.minMb"] = SIZE_WORDS;
    if (max === null) local["sizeLimits.maxMb"] = SIZE_WORDS;
    if (min === null || max === null) {
      setErrors(local);
      settle.current = "invalid";
      return;
    }
    const fields: ProfileFields = {
      qualities: draft.qualities,
      reject: draft.reject,
      prefer: draft.prefer,
      sizeLimits: { minMb: min, maxMb: max },
      audioLanguages: draft.audio,
      subtitleLanguages: draft.subs,
      rejectUpscaled: draft.upscaled,
      rejectRegraded: draft.regraded,
    };
    lock.current = true;
    setBusy("save");
    setErrors({});
    setFormError("");
    try {
      const saved = creating
        ? await api.createProfile(draft.name.trim(), fields)
        : await api.saveProfile(target.name, fields);
      const all = profiles?.profiles ?? [];
      onProfiles({
        defaultMovieProfile: profiles?.defaultMovieProfile ?? "",
        defaultSeriesProfile: profiles?.defaultSeriesProfile ?? "",
        profiles: [...all.filter((p) => p.name !== saved.name), saved].sort(
          (a, b) => a.name.localeCompare(b.name),
        ),
      });
      const d = toDraft(saved);
      setDraft(d);
      setBase(d);
      onToast(
        `Saved profile ${saved.name}.${saved.titles > 0 ? " It applies to future searches only." : ""}`,
        { kind: "ok" },
      );
      if (creating) onSaved(saved.name);
      else root.current?.focus({ preventScroll: true });
    } catch (e) {
      if (e instanceof ProfileRefused) {
        const next: Record<string, string> = {};
        const rest: string[] = [];
        for (const f of e.failures) {
          if (KEYS.includes(f.key)) next[f.key] = sentence(f.message);
          else rest.push(sentence(f.message));
        }
        setErrors(next);
        if (e.failures.length === 0 || rest.length > 0)
          setFormError(rest.join(" ") || sentence(e.message));
        settle.current = "invalid";
      } else if (creating && e instanceof ApiError && e.status === 409) {
        setErrors({ name: sentence(e.message) });
        settle.current = "invalid";
      } else
        onToast(
          failed(
            e,
            "Couldn’t save the profile. Your changes are still here; try again.",
          ),
          {
            kind: "error",
          },
        );
    } finally {
      lock.current = false;
      setBusy(null);
    }
  }

  async function remove(p: Profile) {
    if (lock.current) return;
    lock.current = true;
    setBusy("delete");
    try {
      await api.deleteProfile(p.name);
      onToast(`Deleted profile ${p.name}.`, { kind: "ok" });
      try {
        onProfiles(await api.profiles());
      } catch {
        onReload();
      }
      onDeleted();
    } catch (e) {
      setConfirming(false);
      onToast(failed(e, "Couldn’t delete the profile. Try again."), {
        kind: "error",
      });
      onReload();
    } finally {
      lock.current = false;
      setBusy(null);
    }
  }

  const reason = current ? deleteReason(current, profiles!) : "";
  const kind = current ? defaultOf(profiles!, current.name) : "";
  const reasonId = `${id}-why`;
  const creating = target.kind === "new";
  const showBar = creating || dirty || busy === "save" || formError !== "";
  const ready = creating || dirty;

  return (
    <section
      ref={root}
      className="pe-page"
      data-creating={creating || undefined}
      tabIndex={-1}
      aria-labelledby={labelledBy}
      data-bar={showBar || undefined}
    >
      {current && (
        <header className="pe-head">
          <p className="pe-head-meta">
            <span>{usedBy(current)}</span>
            {kind && <span>Default for {kind}</span>}
            <span className="sg-src">{SOURCE_WORD[current.source]}</span>
          </p>
          {confirming ? (
            <div
              className="pe-confirm"
              role="alertdialog"
              aria-labelledby={`${id}-q`}
            >
              <p id={`${id}-q`}>Delete {current.name}?</p>
              <button
                type="button"
                className="btn-small"
                autoFocus
                onClick={keepIt}
              >
                Keep it
              </button>
              <button
                type="button"
                className="btn-small pe-danger"
                aria-disabled={busy !== null}
                onClick={() => busy === null && void remove(current)}
              >
                {busy === "delete" ? "Deleting" : "Delete"}
              </button>
            </div>
          ) : (
            <button
              ref={deleteButton}
              type="button"
              className="btn-small pe-danger"
              aria-label="Delete profile"
              aria-disabled={reason !== "" || busy !== null}
              aria-describedby={reason ? reasonId : undefined}
              onClick={() => {
                if (reason === "" && busy === null) setConfirming(true);
              }}
            >
              Delete
            </button>
          )}
          {reason && !confirming && (
            <p id={reasonId} className="pe-head-why">
              {reason}
            </p>
          )}
        </header>
      )}
      {creating && (
        <div className="pe-new-head">
          <div className="pe-new-name">
            <label className="pe-sec-title" htmlFor={`${id}-name`}>
              Name
            </label>
            <input
              ref={nameField}
              id={`${id}-name`}
              className="sg-input pe-name"
              type="text"
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              maxLength={64}
              aria-invalid={errors.name ? true : undefined}
              aria-describedby={errors.name ? `${id}-name-err` : undefined}
              value={draft.name}
              onChange={(e) => set({ name: e.target.value }, ["name"])}
              onAnimationEnd={(e) =>
                e.currentTarget.removeAttribute("data-shake")
              }
            />
            {errors.name && (
              <p id={`${id}-name-err`} className="sg-err">
                {errors.name}
              </p>
            )}
          </div>
          <div className="pe-new-start">
            <label className="pe-sec-title" htmlFor={`${id}-start`}>
              Start from
            </label>
            <select
              id={`${id}-start`}
              className="sg-input"
              value={start}
              onChange={(e) => {
                const value = e.target.value;
                const name = draft.name;
                const apply = () => {
                  const d = copyOf(
                    profiles!.profiles.find((p) => p.name === value),
                  );
                  setStart(value);
                  setBase(d);
                  setDraft({ ...d, name });
                  setErrors(
                    (all): Record<string, string> =>
                      all.name ? { name: all.name } : {},
                  );
                };
                if (sameDraft({ ...draft, name: "" }, base)) apply();
                else onAsk(apply);
              }}
            >
              <option value="">Empty</option>
              {profiles!.profiles.map((p) => (
                <option key={p.name} value={p.name}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}
      <QualityList
        accepted={draft.qualities}
        onChange={(qualities) => set({ qualities }, ["qualities"])}
        announce={setSaid}
        error={errors.qualities}
      />
      <ChipField
        legend="Reject tags"
        inputLabel="Add a reject tag"
        hint="A release with one of these is never downloaded automatically."
        items={draft.reject}
        options={TAG_OPTIONS}
        error={errors.reject}
        announce={setSaid}
        onChange={(reject) => set({ reject }, ["reject"])}
      />
      <fieldset className="pe-sec">
        <legend className="pe-sec-title">Reworked video</legend>
        <p className="pe-sec-hint">
          AIOStreams marks a release whose picture was upscaled from a lower
          resolution, or whose colour was regraded by the uploader.
        </p>
        {(
          [
            ["upscaled", "Reject upscaled releases", "rejectUpscaled"],
            ["regraded", "Reject regraded releases", "rejectRegraded"],
          ] as const
        ).map(([field, label, key]) => (
          <label key={field} className="pe-flag">
            <span className="pe-flag-name" aria-hidden="true">
              {label}
            </span>
            <span className="sg-switch">
              <input
                type="checkbox"
                role="switch"
                aria-label={label}
                checked={draft[field]}
                onChange={(e) => set({ [field]: e.target.checked }, [key])}
              />
            </span>
          </label>
        ))}
      </fieldset>
      <ChipField
        legend="Prefer tags, most wanted first"
        inputLabel="Add a prefer tag"
        hint="Within one quality, a release with these ranks higher. Drag a number, or focus it and press ← or →, to reorder."
        items={draft.prefer}
        options={TAG_OPTIONS}
        ordered
        error={errors.prefer}
        announce={setSaid}
        onChange={(prefer) => set({ prefer }, ["prefer"])}
      />
      <ChipField
        legend="Audio languages"
        inputLabel="Add an audio language"
        hint="A release’s audio must include one of these, such as en or es-419. Empty means English."
        items={draft.audio}
        options={LANGUAGES}
        named
        free
        error={errors.audioLanguages}
        announce={setSaid}
        onChange={(audio) => set({ audio }, ["audioLanguages"])}
      />
      <ChipField
        legend="Subtitle languages, best first"
        inputLabel="Add a subtitle language"
        hint="Only a preference: a release with one of these beats an otherwise equal one."
        items={draft.subs}
        options={LANGUAGES}
        named
        free
        ordered
        error={errors.subtitleLanguages}
        announce={setSaid}
        onChange={(subs) => set({ subs }, ["subtitleLanguages"])}
      />
      <fieldset className="pe-sec">
        <legend className="pe-sec-title">Size per release</legend>
        <p id={`${id}-size-hint`} className="pe-sec-hint">
          In megabytes. Leave a side empty for no limit.
        </p>
        <div className="pe-sizes">
          {(
            [
              ["minMb", "Smallest size (MB)", "sizeLimits.minMb", "Smallest"],
              ["maxMb", "Largest size (MB)", "sizeLimits.maxMb", "Largest"],
            ] as const
          ).map(([field, label, key, short], i) => (
            <span key={field} className="pe-size">
              {i === 1 && (
                <span className="pe-size-dash" aria-hidden="true">
                  –
                </span>
              )}
              <label className="pe-size-word" htmlFor={`${id}-${field}`}>
                {short}
              </label>
              <input
                id={`${id}-${field}`}
                className="sg-input pe-size-input"
                type="text"
                inputMode="numeric"
                autoComplete="off"
                aria-label={label}
                aria-invalid={errors[key] ? true : undefined}
                aria-describedby={[
                  `${id}-size-hint`,
                  errors[key] && `${id}-${field}-err`,
                ]
                  .filter(Boolean)
                  .join(" ")}
                value={draft[field]}
                onChange={(e) =>
                  set({ [field]: e.target.value }, [key, "sizeLimits"])
                }
              />
            </span>
          ))}
          <span className="pe-size-unit" aria-hidden="true">
            MB
          </span>
        </div>
        {(
          [
            ["minMb", "sizeLimits.minMb", "Smallest"],
            ["maxMb", "sizeLimits.maxMb", "Largest"],
          ] as const
        ).map(
          ([field, key, word]) =>
            errors[key] && (
              <p key={key} id={`${id}-${field}-err`} className="sg-err">
                {word}: {errors[key]}
              </p>
            ),
        )}
        {errors.sizeLimits && <p className="sg-err">{errors.sizeLimits}</p>}
      </fieldset>
      <p className="sg-sr" role="status">
        {said}
      </p>
      {showBar && (
        <div className="pe-bar">
          {current && current.titles > 0 && (
            <p className="pe-bar-note">Applies to future searches only</p>
          )}
          {formError ? (
            <Alert className="sg-err pe-bar-state">{formError}</Alert>
          ) : (
            dirty &&
            !creating && <p className="pe-bar-state">Unsaved changes</p>
          )}
          <div className="pe-bar-acts">
            {creating ? (
              <button
                type="button"
                className="btn-small"
                aria-disabled={busy !== null}
                onClick={() => busy === null && onCancel()}
              >
                Cancel
              </button>
            ) : (
              <button
                type="button"
                className="btn-small"
                aria-disabled={!dirty || busy !== null}
                onClick={() => dirty && busy === null && discard()}
              >
                Discard
              </button>
            )}
            <button
              type="button"
              className="sg-save"
              aria-label={busy === "save" ? "Saving profile" : "Save profile"}
              aria-disabled={!ready || busy !== null}
              onClick={() => {
                if (ready && busy === null) void save();
              }}
            >
              {busy === "save" ? "Saving" : "Save"}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
