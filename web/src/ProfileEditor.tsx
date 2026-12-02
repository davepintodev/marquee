import { useEffect, useId, useRef, useState } from "react";
import { ApiError, ProfileRefused, type Api } from "./api/client";
import type { Profile, ProfileFields, Profiles } from "./api/types";
import { ListField } from "./ListField";
import { QUALITIES, TAGS } from "./profileOptions";
import { Say, Sk } from "./Skeleton";
import { ErrorState } from "./State";
import type { ToastRaise } from "./Toast";
import { useEscape } from "./useEscape";
import type { ProfileList } from "./useProfiles";
import "./profile-editor.css";

interface Draft {
  name: string;
  qualities: string[];
  reject: string[];
  prefer: string[];
  minMb: string;
  maxMb: string;
  audio: string[];
  subs: string[];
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
});

const sameDraft = (a: Draft, b: Draft) =>
  JSON.stringify(a) === JSON.stringify(b);

function whole(text: string) {
  const t = text.trim();
  if (t === "") return 0;
  return /^\d+$/.test(t) ? Number(t) : null;
}

const SIZE_WORDS = "Enter a whole number of megabytes, or 0 for no limit";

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

function deleteReason(p: Profile, all: Profiles) {
  const why: string[] = [];
  if (p.titles > 0) why.push(`used by ${plural(p.titles, "title", "titles")}`);
  const kind = defaultOf(all, p.name);
  if (kind) why.push(`the default for ${kind}`);
  const parts: string[] = [];
  if (why.length > 0)
    parts.push(`${sentence(why.join(" and "))}, so it can’t be deleted.`);
  if (p.source === "file")
    parts.push("It comes from the config file, so it can’t be deleted here.");
  if (p.source === "default")
    parts.push("It is built in, so it can’t be deleted.");
  return parts.join(" ");
}

type Target = { kind: "new" } | { kind: "edit"; name: string };

type Asking =
  { kind: "discard"; then: Target | null } | { kind: "delete" } | null;

interface Props {
  api: Api;
  list: ProfileList;
  onProfiles: (p: Profiles) => void;
  onReload: () => void;
  onToast: ToastRaise;
  onDirty: (dirty: boolean) => void;
  paused: boolean;
}

export function ProfileEditor({
  api,
  list,
  onProfiles,
  onReload,
  onToast,
  onDirty,
  paused,
}: Props) {
  const headId = useId();
  const [open, setOpen] = useState<Target | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [base, setBase] = useState<Draft>(EMPTY);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState<"save" | "delete" | null>(null);
  const [asking, setAsking] = useState<Asking>(null);
  const [said, setSaid] = useState("");
  const opener = useRef<HTMLElement | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const nameField = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const raised = useRef<() => HTMLElement | null | undefined>(undefined);
  const lock = useRef(false);
  const settle = useRef<"title" | "invalid" | null>(null);

  const profiles = list.status === "ok" ? list.profiles : null;
  const current =
    open?.kind === "edit"
      ? (profiles?.profiles.find((p) => p.name === open.name) ?? null)
      : null;
  const editing = open !== null && (open.kind === "new" || current !== null);
  const dirty = editing && !sameDraft(draft, base);

  useEffect(() => {
    onDirty(dirty);
  }, [dirty, onDirty]);
  useEffect(() => () => onDirty(false), [onDirty]);

  useEffect(() => {
    if (!settle.current) return;
    const what = settle.current;
    settle.current = null;
    if (what === "invalid") {
      panel.current
        ?.querySelector<HTMLElement>('[aria-invalid="true"]')
        ?.focus();
    } else if (open?.kind === "new") nameField.current?.focus();
    else title.current?.focus();
  });

  const show = (target: Target | null) => {
    setOpen(target);
    setAsking(null);
    setErrors({});
    setFormError("");
    setSaid("");
    if (target === null) return;
    const p =
      target.kind === "edit"
        ? profiles?.profiles.find((x) => x.name === target.name)
        : undefined;
    const d = p ? toDraft(p) : EMPTY;
    setDraft(d);
    setBase(d);
    settle.current = "title";
    requestAnimationFrame(() =>
      panel.current?.scrollIntoView?.({ block: "nearest" }),
    );
  };

  const request = (target: Target | null, from?: HTMLElement | null) => {
    if (dirty) {
      ask({ kind: "discard", then: target });
      return;
    }
    if (from !== undefined) opener.current = from;
    show(target);
    if (target === null) restoreFocus();
  };

  const ask = (a: NonNullable<Asking>) => {
    const was = document.activeElement as HTMLElement | null;
    raised.current = () => {
      if (a.kind === "delete")
        return panel.current?.querySelector<HTMLElement>(
          '[aria-label="Delete profile"]',
        );
      return was?.isConnected && was !== document.body ? was : title.current;
    };
    setAsking(a);
  };

  const keepEditing = () => {
    setAsking(null);
    const back = raised.current;
    requestAnimationFrame(() => (back?.() ?? title.current)?.focus());
  };

  const restoreFocus = () =>
    requestAnimationFrame(() => {
      const o = opener.current;
      (o?.isConnected ? o : addButton.current)?.focus();
    });

  const discard = (then: Target | null) => {
    show(then);
    if (then === null) restoreFocus();
  };

  useEscape(editing && !paused, () => {
    if (asking) keepEditing();
    else if (dirty) ask({ kind: "discard", then: null });
    else request(null);
  });

  const set = (over: Partial<Draft>, keys: string[] = []) => {
    setDraft((d) => ({ ...d, ...over }));
    if (keys.length > 0)
      setErrors((all) => {
        const rest = { ...all };
        keys.forEach((k) => delete rest[k]);
        return rest;
      });
  };

  async function save() {
    if (lock.current || !open) return;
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
    };
    const creating = open.kind === "new";
    lock.current = true;
    setBusy("save");
    setErrors({});
    setFormError("");
    try {
      const saved = creating
        ? await api.createProfile(draft.name.trim(), fields)
        : await api.saveProfile((open as { name: string }).name, fields);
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
      setOpen({ kind: "edit", name: saved.name });
      settle.current = "title";
      onToast(
        `Saved profile ${saved.name}.${saved.titles > 0 ? " It applies to future searches only." : ""}`,
        { kind: "ok" },
      );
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
        onToast(e instanceof Error ? e.message : "Something went wrong.", {
          kind: "error",
        });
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
      setAsking(null);
      setOpen(null);
      restoreFocus();
      onToast(`Deleted profile ${p.name}.`, { kind: "ok" });
      try {
        onProfiles(await api.profiles());
      } catch {
        onReload();
      }
    } catch (e) {
      setAsking(null);
      onToast(e instanceof Error ? e.message : "Something went wrong.", {
        kind: "error",
      });
      onReload();
    } finally {
      lock.current = false;
      setBusy(null);
    }
  }

  return (
    <section className="pe" aria-labelledby={headId}>
      <h3 id={headId} className="sg-group-name">
        Quality profiles
      </h3>
      <p className="sg-note">
        A profile says which releases marquee accepts and how it ranks them.
        Changing one affects later searches only.
      </p>
      {list.status === "loading" && (
        <div aria-busy="true">
          <Say>Loading profiles</Say>
          <div aria-hidden="true">
            <Sk shape="row" />
            <Sk shape="row" />
          </div>
        </div>
      )}
      {list.status === "error" && (
        <ErrorState
          fit="page"
          action={{ label: "Try again", onClick: onReload }}
        >
          {list.message}
        </ErrorState>
      )}
      {profiles && (
        <>
          <ul className="sg-rows">
            {profiles.profiles.map((p) => {
              const kind = defaultOf(profiles, p.name);
              const isOpen = open?.kind === "edit" && open.name === p.name;
              return (
                <li key={p.name} className="sg-row pe-summary">
                  <div className="sg-text">
                    <span className="sg-label">{p.name}</span>
                    <div className="sg-meta">
                      <span className="sg-src">{SOURCE_WORD[p.source]}</span>
                      <span>{usedBy(p)}</span>
                      {kind && <span>Default for {kind}</span>}
                    </div>
                  </div>
                  <div className="sg-ctl">
                    <button
                      type="button"
                      className="bd-act"
                      aria-label={`Edit ${p.name}`}
                      aria-expanded={isOpen}
                      onClick={(e) =>
                        isOpen
                          ? request(null)
                          : request(
                              { kind: "edit", name: p.name },
                              e.currentTarget,
                            )
                      }
                    >
                      Edit
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="pe-addbar">
            <button
              ref={addButton}
              type="button"
              className="bd-act"
              aria-expanded={open?.kind === "new"}
              onClick={(e) =>
                open?.kind === "new"
                  ? request(null)
                  : request({ kind: "new" }, e.currentTarget)
              }
            >
              Add profile
            </button>
          </div>
          {editing && open && (
            <div
              ref={panel}
              className="pe-panel"
              role="group"
              aria-label={
                open.kind === "new" ? "New profile" : `Editing ${open.name}`
              }
            >
              <div className="pe-head">
                <div className="sg-text">
                  <h4 ref={title} tabIndex={-1} className="pe-title">
                    {open.kind === "new" ? "New profile" : open.name}
                  </h4>
                  {current && (
                    <div className="sg-meta">
                      <span className="sg-src">
                        {SOURCE_WORD[current.source]}
                      </span>
                      <span>{usedBy(current)}</span>
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  className="bd-act"
                  aria-label="Close editor"
                  onClick={() => request(null)}
                >
                  Close
                </button>
              </div>
              {asking?.kind === "discard" && (
                <Ask
                  question="Discard unsaved changes?"
                  keep="Keep editing"
                  confirm="Discard"
                  onKeep={keepEditing}
                  onConfirm={() => discard(asking.then)}
                />
              )}
              {current && current.titles > 0 && (
                <p className="pe-note">
                  Used by {plural(current.titles, "title", "titles")}. A saved
                  change applies to future searches only: nothing is searched
                  again and no file is replaced.
                </p>
              )}
              {open.kind === "new" && (
                <div className="pe-field">
                  <label className="sg-label" htmlFor={`${headId}-name`}>
                    Name
                  </label>
                  <input
                    ref={nameField}
                    id={`${headId}-name`}
                    className="sg-input"
                    type="text"
                    autoComplete="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    maxLength={64}
                    aria-invalid={errors.name ? true : undefined}
                    aria-describedby={
                      errors.name ? `${headId}-name-err` : undefined
                    }
                    value={draft.name}
                    onChange={(e) => set({ name: e.target.value }, ["name"])}
                  />
                  {errors.name && (
                    <p id={`${headId}-name-err`} className="sg-err">
                      {errors.name}
                    </p>
                  )}
                </div>
              )}
              <ListField
                legend="Qualities, best first"
                addLabel="Add a quality"
                addButton="Add quality"
                items={draft.qualities}
                ordered
                options={QUALITIES}
                hint="Releases of any other quality are skipped. Drag, or use the arrows, to put the best first."
                error={errors.qualities}
                announce={setSaid}
                onChange={(qualities) => set({ qualities }, ["qualities"])}
              />
              <ListField
                legend="Reject tags"
                addLabel="Add a reject tag"
                addButton="Add reject tag"
                items={draft.reject}
                options={TAGS}
                hint="A release with one of these is never downloaded automatically."
                error={errors.reject}
                announce={setSaid}
                onChange={(reject) => set({ reject }, ["reject"])}
              />
              <ListField
                legend="Prefer tags, most wanted first"
                addLabel="Add a prefer tag"
                addButton="Add prefer tag"
                items={draft.prefer}
                ordered
                options={TAGS}
                hint="Within one quality, a release with these ranks higher."
                error={errors.prefer}
                announce={setSaid}
                onChange={(prefer) => set({ prefer }, ["prefer"])}
              />
              <ListField
                legend="Audio languages"
                addLabel="Add an audio language"
                addButton="Add audio language"
                items={draft.audio}
                hint="A release’s audio must include one of these, such as en or es-419. Empty means English."
                error={errors.audioLanguages}
                announce={setSaid}
                onChange={(audio) => set({ audio }, ["audioLanguages"])}
              />
              <ListField
                legend="Subtitle languages, best first"
                addLabel="Add a subtitle language"
                addButton="Add subtitle language"
                items={draft.subs}
                ordered
                hint="Only a preference: a release with one of these beats an otherwise equal one."
                error={errors.subtitleLanguages}
                announce={setSaid}
                onChange={(subs) => set({ subs }, ["subtitleLanguages"])}
              />
              <fieldset className="pe-field">
                <legend className="sg-label">Size limits</legend>
                <p className="sg-desc">
                  Per release, in megabytes. Empty means no limit.
                </p>
                <div className="pe-sizes">
                  {(
                    [
                      ["minMb", "Smallest size (MB)", "sizeLimits.minMb"],
                      ["maxMb", "Largest size (MB)", "sizeLimits.maxMb"],
                    ] as const
                  ).map(([field, label, key]) => (
                    <div key={field} className="pe-size">
                      <label className="sg-desc" htmlFor={`${headId}-${field}`}>
                        {label}
                      </label>
                      <input
                        id={`${headId}-${field}`}
                        className="sg-input"
                        type="text"
                        inputMode="numeric"
                        autoComplete="off"
                        aria-invalid={errors[key] ? true : undefined}
                        aria-describedby={
                          errors[key] ? `${headId}-${field}-err` : undefined
                        }
                        value={draft[field]}
                        onChange={(e) =>
                          set({ [field]: e.target.value }, [key, "sizeLimits"])
                        }
                      />
                      {errors[key] && (
                        <p id={`${headId}-${field}-err`} className="sg-err">
                          {errors[key]}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
                {errors.sizeLimits && (
                  <p className="sg-err">{errors.sizeLimits}</p>
                )}
              </fieldset>
              <p className="sg-sr" role="status">
                {said}
              </p>
              {(dirty || busy === "save" || formError) && (
                <div className="sg-foot">
                  <button
                    type="button"
                    className="sg-save"
                    aria-label="Save profile"
                    aria-disabled={!dirty || busy !== null}
                    onClick={() => {
                      if (dirty && busy === null) void save();
                    }}
                  >
                    {busy === "save" ? "Saving" : "Save"}
                  </button>
                  {formError ? (
                    <p className="sg-err" role="alert">
                      {formError}
                    </p>
                  ) : (
                    <p className="sg-hint">Unsaved changes</p>
                  )}
                </div>
              )}
              {current && (
                <DeleteRow
                  profile={current}
                  all={profiles}
                  asking={asking?.kind === "delete"}
                  busy={busy === "delete"}
                  onAsk={() => ask({ kind: "delete" })}
                  onKeep={keepEditing}
                  onConfirm={() => void remove(current)}
                />
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}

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
];

function Ask({
  question,
  keep,
  confirm,
  onKeep,
  onConfirm,
}: {
  question: string;
  keep: string;
  confirm: string;
  onKeep: () => void;
  onConfirm: () => void;
}) {
  const id = useId();
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => first.current?.focus(), []);
  return (
    <div className="sg-ask pe-ask" role="alertdialog" aria-labelledby={id}>
      <p id={id}>{question}</p>
      <button ref={first} type="button" className="bd-act" onClick={onKeep}>
        {keep}
      </button>
      <button type="button" className="bd-act sg-danger" onClick={onConfirm}>
        {confirm}
      </button>
    </div>
  );
}

function DeleteRow({
  profile,
  all,
  asking,
  busy,
  onAsk,
  onKeep,
  onConfirm,
}: {
  profile: Profile;
  all: Profiles;
  asking: boolean;
  busy: boolean;
  onAsk: () => void;
  onKeep: () => void;
  onConfirm: () => void;
}) {
  const reasonId = useId();
  const reason = deleteReason(profile, all);
  const blocked = reason !== "";
  if (asking)
    return (
      <Ask
        question={`Delete ${profile.name}?`}
        keep="Keep it"
        confirm="Delete"
        onKeep={onKeep}
        onConfirm={onConfirm}
      />
    );
  return (
    <div className="pe-delete">
      <button
        type="button"
        className="bd-act sg-danger"
        aria-label="Delete profile"
        aria-disabled={blocked || busy}
        aria-describedby={blocked ? reasonId : undefined}
        onClick={() => !blocked && !busy && onAsk()}
      >
        Delete
      </button>
      {blocked && (
        <p id={reasonId} className="sg-hint">
          {reason}
        </p>
      )}
    </div>
  );
}
