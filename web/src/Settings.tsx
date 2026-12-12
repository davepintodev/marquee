import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { SettingsRefused, type Api } from "./api/client";
import type { Setting, SettingsSaved } from "./api/types";
import { ForgetToken } from "./ForgetToken";
import { Tip } from "./Tip";
import {
  IconLock,
  IconSearch,
  IconButton,
  IconFile,
  IconEdit,
  IconTrash,
  IconUndo,
} from "./icons";
import { Page } from "./Page";
import {
  guardLeaving,
  hrefOf,
  leaveProfile,
  pushTo,
  replaceWith,
  type ProfileTarget,
  type Route,
} from "./route";
import { DESCRIPTIONS, envName } from "./settingsInfo";
import { Say, Sk } from "./Skeleton";
import { ErrorState } from "./State";
import { Alert } from "./Alert";
import type { ToastRaise } from "./Toast";
import { useEscape } from "./useEscape";
import { ProfileList, ProfilePage } from "./ProfileEditor";
import { useProfileList } from "./useProfiles";
import "./settings.css";
import { failed } from "./failure";

type Edit =
  | { kind: "value"; value: string }
  | { kind: "replace"; value: string }
  | { kind: "clear" };

const GROUPS = [
  { id: "sources", title: "Sources", api: ["sources"] },
  { id: "server", title: "Server", api: ["paths", "server"], readOnly: true },
  {
    id: "integrations",
    title: "Integrations",
    api: ["media_server", "subtitles"],
  },
  { id: "downloads", title: "Downloads", api: ["torbox", "schedule"] },
  { id: "profiles", title: "Profiles", api: ["profiles"] },
] as const;

type Group = (typeof GROUPS)[number];

const SOURCE_WORD = {
  env: "Server",
  saved: "Saved",
  file: "Config file",
  default: "Default",
} as const;

const groupRows = (g: Group, list: Setting[]) =>
  list
    .filter((s) => (g.api as readonly string[]).includes(s.group))
    .sort(
      (a, b) =>
        g.api.indexOf(a.group as never) - g.api.indexOf(b.group as never),
    );

function matches(s: Setting, needle: string) {
  const hay = [s.label, DESCRIPTIONS[s.key] ?? "", s.key, envName(s.key)];
  return hay.some((h) => h.toLowerCase().includes(needle));
}

const original = (s: Setting) => (s.value == null ? "" : String(s.value));

function sameEdit(a: Edit | undefined, b: Edit | undefined) {
  if (!a || !b) return a === b;
  return (
    a.kind === b.kind &&
    (a.kind === "clear" || a.value === (b as typeof a).value)
  );
}

function isDirty(s: Setting, e: Edit | undefined) {
  if (!e) return false;
  if (e.kind === "clear") return true;
  if (e.kind === "replace") return e.value.trim() !== "";
  return e.value !== original(s);
}

// A number that is not one is sent as typed, so marquee refuses it in words; JSON would turn NaN into null, which reverts.
function toPatch(s: Setting, e: Edit): string | number | boolean {
  if (e.kind === "clear") return "";
  const text = e.value.trim();
  if (e.kind === "replace") return text;
  if (s.type === "boolean") return text === "true";
  if (s.type === "integer" && text !== "" && Number.isFinite(Number(text)))
    return Number(text);
  return text;
}

function shownValue(s: Setting) {
  if (s.secret) return s.set ? "••••••" : "Not set";
  if (s.value == null || s.value === "") return "Not set";
  if (s.type === "boolean") return s.value === true ? "On" : "Off";
  return String(s.value);
}

const sentence = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

function summary(checks: SettingsSaved["checks"]) {
  const words = checks.map((c) =>
    c.status === "ok"
      ? `${c.name} check passed.`
      : `${c.name} check failed: ${c.message}`,
  );
  return {
    text: words.join(" "),
    ok: checks.every((c) => c.status === "ok"),
  };
}

interface Props {
  api: Api;
  profile?: ProfileTarget;
  onForget?: () => void;
  onClose: () => void;
  onToast: ToastRaise;
}

type Load =
  | { status: "loading" }
  | { status: "ok" }
  | { status: "error"; message: string };

export function Settings({ api, profile, onForget, onClose, onToast }: Props) {
  const [list, setList] = useState<Setting[]>([]);
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [round, setRound] = useState(0);
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [groupErrors, setGroupErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [active, setActive] = useState<Group["id"]>("sources");
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const pane = useRef<HTMLDivElement>(null);
  const refocus = useRef(false);
  const lock = useRef(false);
  const keep = useRef<HTMLButtonElement>(null);
  const profiles = useProfileList(api);
  const [profileDirty, setProfileDirty] = useState(false);
  const profileDirtyRef = useRef(false);
  // The ref is set with the state, not an effect later, so an Esc pressed right after a keystroke already sees the edit.
  const markProfileDirty = useCallback((d: boolean) => {
    profileDirtyRef.current = d;
    setProfileDirty(d);
  }, []);
  // A step the owner already agreed to (Discard, a save, a delete) goes through the guard once without asking.
  const passing = useRef(false);
  const [returnTo, setReturnTo] = useState<string | null>(null);
  const shownProfile = useRef(profile);
  useEffect(() => {
    passing.current = false;
    const was = shownProfile.current;
    shownProfile.current = profile;
    if (was && !profile) setReturnTo(was.kind === "edit" ? was.name : "");
    if (profile) setActive("profiles");
  }, [profile]);
  useEffect(() => {
    if (returnTo !== null) setReturnTo(null);
  }, [returnTo]);

  useEffect(() => {
    const ctl = new AbortController();
    api.settings(ctl.signal).then(
      (s) => {
        if (ctl.signal.aborted) return;
        setList(s);
        setLoad({ status: "ok" });
      },
      (e) =>
        !ctl.signal.aborted &&
        setLoad({
          status: "error",
          message: failed(e, "Couldn’t load Settings. Reload to try again."),
        }),
    );
    return () => ctl.abort();
  }, [api, round]);

  const dirty = profileDirty || list.some((s) => isDirty(s, edits[s.key]));

  const dirtyRef = useRef(false);
  const leaving = useRef(false);
  const before = useRef<HTMLElement | null>(null);
  useEffect(() => {
    dirtyRef.current = dirty;
  }, [dirty]);

  const then = useRef<(() => void) | null>(null);
  const askingRef = useRef(false);
  const ask = useCallback((proceed?: () => void) => {
    if (!askingRef.current) {
      before.current = document.activeElement as HTMLElement | null;
      askingRef.current = true;
    }
    then.current = proceed ?? null;
    setAsking(true);
  }, []);
  const keepEditing = useCallback(() => {
    then.current = null;
    askingRef.current = false;
    setAsking(false);
    before.current?.focus();
  }, []);
  const leave = useCallback(() => {
    leaving.current = true;
    onClose();
  }, [onClose]);
  const discard = () => {
    const proceed = then.current;
    if (!proceed) return leave();
    then.current = null;
    askingRef.current = false;
    setAsking(false);
    proceed();
    before.current?.focus();
  };
  const toList = useCallback(() => {
    passing.current = true;
    leaveProfile();
  }, []);
  const offProfile = useCallback(
    (then: () => void) => {
      if (profileDirtyRef.current) ask(then);
      else then();
    },
    [ask],
  );
  const requestClose = useCallback(() => {
    if (asking) keepEditing();
    else if (query !== "") {
      setQuery("");
      search.current?.focus();
    } else if (profile) offProfile(toList);
    else if (dirty) ask();
    else leave();
  }, [
    asking,
    query,
    profile,
    dirty,
    ask,
    keepEditing,
    leave,
    offProfile,
    toList,
  ]);
  const closeAll = useCallback(() => {
    if (asking) keepEditing();
    else if (dirty) ask();
    else leave();
  }, [asking, dirty, ask, keepEditing, leave]);
  useEscape(true, requestClose);
  useEffect(() => {
    if (asking) keep.current?.focus();
  }, [asking]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target;
      if (
        t instanceof HTMLElement &&
        (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))
      )
        return;
      e.preventDefault();
      search.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    guardLeaving((next: Route) => {
      if (passing.current) {
        passing.current = false;
        return false;
      }
      if (leaving.current) return false;
      if (next.name === "settings") {
        if (!profileDirtyRef.current) return false;
        ask(() => {
          passing.current = true;
          replaceWith(next);
        });
        return true;
      }
      if (!dirtyRef.current) return false;
      ask();
      return true;
    });
    return () => guardLeaving(null);
  }, [ask]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  useEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    const a = document.activeElement;
    if (!a || a === document.body) pane.current?.focus();
  });

  const edit = (key: string, e: Edit | undefined) =>
    setEdits((all) => {
      const rest = { ...all };
      if (e) rest[key] = e;
      else delete rest[key];
      return rest;
    });
  const forget = (keys: string[]) => {
    setEdits((all) => {
      const rest = { ...all };
      keys.forEach((k) => delete rest[k]);
      return rest;
    });
    setErrors((all) => {
      const rest = { ...all };
      keys.forEach((k) => delete rest[k]);
      return rest;
    });
  };

  const fail = (e: unknown) =>
    onToast(
      failed(e, "Couldn’t save. Your changes are still here; try again."),
      {
        kind: "error",
      },
    );

  async function save(g: Group, rows: Setting[]) {
    if (lock.current) return;
    const changed = rows.filter((s) => isDirty(s, edits[s.key]));
    if (changed.length === 0) return;
    lock.current = true;
    setBusy(g.id);
    setGroupErrors((all) => ({ ...all, [g.id]: "" }));
    setErrors((all) => {
      const rest = { ...all };
      rows.forEach((s) => delete rest[s.key]);
      return rest;
    });
    try {
      const out = await api.saveSettings(
        Object.fromEntries(
          changed.map((s) => [s.key, toPatch(s, edits[s.key])]),
        ),
      );
      setList(out.settings);
      const sent = Object.fromEntries(
        changed.map((s) => [s.key, edits[s.key]]),
      );
      setEdits((all) => {
        const rest = { ...all };
        for (const [k, e] of Object.entries(sent))
          if (sameEdit(all[k], e)) delete rest[k];
        return rest;
      });
      refocus.current = true;
      if (g.id === "profiles") profiles.reload();
      const checks = summary(out.checks);
      onToast(`Saved ${g.title}.${checks.text && ` ${checks.text}`}`, {
        kind: checks.ok ? "ok" : "warn",
      });
    } catch (e) {
      if (e instanceof SettingsRefused) {
        const keys = new Set(rows.map((s) => s.key));
        const mine = e.failures.filter((f) => keys.has(f.key));
        setErrors((all) => ({
          ...all,
          ...Object.fromEntries(mine.map((f) => [f.key, sentence(f.message)])),
        }));
        if (mine.length === 0 || mine.length < e.failures.length)
          setGroupErrors((all) => ({ ...all, [g.id]: sentence(e.message) }));
      } else fail(e);
    } finally {
      lock.current = false;
      setBusy(null);
    }
  }

  async function revert(s: Setting) {
    if (lock.current) return;
    lock.current = true;
    setBusy(s.key);
    try {
      const out = await api.saveSettings({ [s.key]: null });
      setList(out.settings);
      forget([s.key]);
      const now = out.settings.find((x) => x.key === s.key);
      const checks = summary(out.checks);
      onToast(
        `Reverted ${s.label} to the ${now ? SOURCE_WORD[now.source].toLowerCase() : "default"}.${checks.text && ` ${checks.text}`}`,
        { kind: checks.ok ? "ok" : "warn" },
      );
    } catch (e) {
      fail(e);
    } finally {
      lock.current = false;
      setBusy(null);
    }
  }

  const needle = query.trim().toLowerCase();
  const searching = needle !== "";
  const crumbId = useId();
  const shown = GROUPS.filter((g) => searching || g.id === active)
    .map((g) => {
      const all = groupRows(g, list);
      return {
        group: g,
        all,
        rows: searching ? all.filter((s) => matches(s, needle)) : all,
      };
    })
    .filter((x) => x.rows.length > 0);
  const unsaved = (g: Group) =>
    (g.id === "profiles" && profileDirty) ||
    groupRows(g, list).some((s) => isDirty(s, edits[s.key]));
  const current = profile
    ? GROUPS[GROUPS.length - 1]
    : (GROUPS.find((g) => g.id === active) ?? GROUPS[0]);
  const onPage = profile !== undefined && !searching;
  const openProfile = (t: ProfileTarget) =>
    pushTo({ name: "settings", profile: t }, "profile");

  return (
    <Page
      heading="Settings"
      tabName={
        profile && (profile.kind === "new" ? "New profile" : profile.name)
      }
      onClose={profile ? closeAll : requestClose}
      className="page-board page-settings"
      crumb={
        <>
          <span className="sg-sep" aria-hidden="true">
            /
          </span>
          {onPage ? (
            <>
              <a
                className="sg-crumb sg-crumb-link"
                href={hrefOf({ name: "settings" })}
                onClick={(e) => {
                  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey)
                    return;
                  e.preventDefault();
                  offProfile(toList);
                }}
              >
                Profiles
              </a>
              <span className="sg-sep" aria-hidden="true">
                /
              </span>
              <h2 id={crumbId} className="sg-crumb sg-crumb-here">
                {profile.kind === "new" ? "New profile" : profile.name}
              </h2>
            </>
          ) : (
            <h2 id={crumbId} className="sg-crumb">
              {searching ? "Search results" : current.title}
            </h2>
          )}
        </>
      }
    >
      <div className="sg-rail">
        <label className="sg-search">
          <IconSearch />
          <input
            ref={search}
            type="text"
            inputMode="search"
            enterKeyHint="search"
            aria-label="Search settings"
            placeholder="Search"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            value={query}
            onChange={(e) => {
              const v = e.target.value;
              if (profile && v.trim() !== "")
                offProfile(() => {
                  toList();
                  setQuery(v);
                });
              else setQuery(v);
            }}
          />
          <kbd aria-hidden="true">/</kbd>
        </label>
        <nav className="sg-nav" aria-label="Settings sections">
          {GROUPS.map((g) => (
            <button
              key={g.id}
              type="button"
              className="sg-tab"
              aria-current={
                !searching && !profile && g.id === active ? "page" : undefined
              }
              onClick={() => {
                const go = () => {
                  setActive(g.id);
                  setQuery("");
                };
                if (profile)
                  offProfile(() => {
                    toList();
                    go();
                  });
                else go();
              }}
            >
              {g.title}
              {unsaved(g) && (
                <>
                  <i className="sg-dot" aria-hidden="true" />
                  <span className="sg-sr">, unsaved changes</span>
                </>
              )}
            </button>
          ))}
        </nav>
      </div>
      <div ref={pane} className="sg-pane" tabIndex={-1}>
        {asking && (
          <div className="sg-ask" role="group" aria-labelledby="sg-ask-q">
            <p id="sg-ask-q">Discard unsaved changes?</p>
            <button
              ref={keep}
              type="button"
              className="bd-act"
              onClick={keepEditing}
            >
              Keep editing
            </button>
            <button
              type="button"
              className="bd-act sg-danger"
              onClick={discard}
            >
              Discard
            </button>
          </div>
        )}
        <div className="sg-body" aria-busy={load.status === "loading"}>
          {load.status === "loading" && (
            <>
              <Say>Loading settings</Say>
              <div aria-hidden="true">
                <Sk shape="line" width={160} />
                <Sk shape="row" />
                <Sk shape="row" />
              </div>
            </>
          )}
          {load.status === "error" && (
            <ErrorState
              fit="page"
              action={{
                label: "Try again",
                onClick: () => {
                  setLoad({ status: "loading" });
                  setRound((n) => n + 1);
                },
              }}
            >
              {load.message}
            </ErrorState>
          )}
          {load.status === "ok" && searching && shown.length === 0 && (
            <p className="sg-empty" role="status">
              No setting matches “{query.trim()}”.
            </p>
          )}
          {load.status === "ok" && onPage && (
            <ProfilePage
              key={hrefOf({ name: "settings", profile })}
              api={api}
              list={profiles.list}
              target={profile}
              labelledBy={crumbId}
              paused={asking}
              onProfiles={(p) =>
                profiles.setList({ status: "ok", profiles: p })
              }
              onReload={profiles.reload}
              onToast={onToast}
              onDirty={markProfileDirty}
              onSaved={(name) => {
                passing.current = true;
                replaceWith({
                  name: "settings",
                  profile: { kind: "edit", name },
                });
              }}
              onDeleted={() => {
                setProfileDirty(false);
                profileDirtyRef.current = false;
                toList();
              }}
              onBack={() => offProfile(toList)}
              onAsk={ask}
              onCancel={() => {
                setProfileDirty(false);
                profileDirtyRef.current = false;
                toList();
              }}
            />
          )}
          {load.status === "ok" &&
            !onPage &&
            shown.map(({ group, all, rows }) => (
              <GroupBlock
                key={group.id}
                group={group}
                all={all}
                rows={rows}
                titled={searching}
                labelledBy={crumbId}
                edits={edits}
                errors={errors}
                error={groupErrors[group.id] ?? ""}
                busy={busy}
                profileNames={
                  profiles.list.status === "ok"
                    ? profiles.list.profiles.profiles.map((p) => p.name)
                    : []
                }
                onEdit={edit}
                onSave={save}
                onForget={onForget}
                onRevert={revert}
              >
                {group.id === "profiles" && !searching && (
                  <ProfileList
                    list={profiles.list}
                    focus={returnTo}
                    onOpen={openProfile}
                    onReload={profiles.reload}
                  />
                )}
              </GroupBlock>
            ))}
        </div>
      </div>
    </Page>
  );
}

function GroupBlock({
  group,
  all,
  rows,
  titled,
  labelledBy,
  edits,
  errors,
  error,
  busy,
  profileNames,
  onEdit,
  onSave,
  onForget,
  onRevert,
  children,
}: {
  group: Group;
  all: Setting[];
  rows: Setting[];
  titled: boolean;
  labelledBy: string;
  edits: Record<string, Edit>;
  errors: Record<string, string>;
  error: string;
  busy: string | null;
  profileNames: string[];
  onEdit: (key: string, e: Edit | undefined) => void;
  onSave: (g: Group, rows: Setting[]) => void;
  onForget?: () => void;
  onRevert: (s: Setting) => void;
  children?: ReactNode;
}) {
  const ownId = useId();
  const readOnly = "readOnly" in group;
  const changed = all.some((s) => isDirty(s, edits[s.key]));
  const saving = busy === group.id;
  return (
    <section className="sg-group" aria-labelledby={titled ? ownId : labelledBy}>
      {titled && (
        <h3 id={ownId} className="sg-group-name">
          {group.title}
        </h3>
      )}
      <ul className="sg-rows">
        {rows.map((s) => (
          <Row
            key={s.key}
            setting={s}
            readOnly={readOnly}
            edit={edits[s.key]}
            error={errors[s.key]}
            busy={busy !== null}
            profileNames={profileNames}
            onEdit={(e) => onEdit(s.key, e)}
            onForget={onForget}
            onRevert={() => onRevert(s)}
          />
        ))}
      </ul>
      {!readOnly && (changed || saving || error) && (
        <div className="sg-foot" data-pinned={!titled}>
          <button
            type="button"
            className="sg-save"
            aria-label={`${saving ? "Saving" : "Save"} ${group.title}`}
            aria-disabled={!changed || busy !== null}
            onClick={() => {
              if (changed && busy === null) onSave(group, all);
            }}
          >
            {saving ? "Saving" : "Save"}
          </button>
          {error ? (
            <Alert className="sg-err">{error}</Alert>
          ) : (
            <p className="sg-hint">Unsaved changes</p>
          )}
        </div>
      )}
      {children}
    </section>
  );
}

function Row({
  setting: s,
  readOnly,
  edit,
  error,
  busy,
  profileNames,
  onEdit,
  onForget,
  onRevert,
}: {
  setting: Setting;
  readOnly: boolean;
  edit: Edit | undefined;
  error: string | undefined;
  busy: boolean;
  profileNames: string[];
  onEdit: (e: Edit | undefined) => void;
  onForget?: () => void;
  onRevert: () => void;
}) {
  const id = useId();
  const errId = `${id}-err`;
  const descId = `${id}-desc`;
  const info = DESCRIPTIONS[s.key];
  const editable = s.editable && !readOnly;
  const fieldProps = {
    id,
    "aria-invalid": error ? true : undefined,
    "aria-describedby":
      [info && descId, error && errId].filter(Boolean).join(" ") || undefined,
  };
  const value = edit?.kind === "value" ? edit.value : original(s);

  let control;
  if (s.key === "api_token") {
    control = (
      <section className="sg-val" aria-label={s.label}>
        {onForget ? (
          <>
            This browser is unlocked. <ForgetToken onForget={onForget} />
          </>
        ) : (
          "No API token is set."
        )}
      </section>
    );
  } else if (!editable) {
    control = <span className="sg-val">{shownValue(s)}</span>;
  } else if (s.secret) {
    if (edit?.kind === "replace")
      control = (
        <span className="sg-inline">
          <input
            {...fieldProps}
            className="sg-input"
            type="password"
            autoComplete="off"
            spellCheck={false}
            autoFocus
            value={edit.value}
            onChange={(e) => onEdit({ kind: "replace", value: e.target.value })}
          />
          <IconButton
            quiet
            label="Cancel"
            name={`Cancel ${s.label}`}
            onClick={() => onEdit(undefined)}
          >
            <IconUndo />
          </IconButton>
        </span>
      );
    else if (edit?.kind === "clear")
      control = (
        <span className="sg-inline">
          <span className="sg-val">Will be cleared on save</span>
          <IconButton
            quiet
            label="Undo"
            name={`Undo clearing ${s.label}`}
            onClick={() => onEdit(undefined)}
          >
            <IconUndo />
          </IconButton>
        </span>
      );
    else
      control = (
        <span className="sg-inline">
          <span className="sg-val">{shownValue(s)}</span>
          <IconButton
            quiet
            label={s.set ? "Replace" : "Add"}
            name={`${s.set ? "Replace" : "Add"} ${s.label}`}
            onClick={() => onEdit({ kind: "replace", value: "" })}
          >
            <IconEdit />
          </IconButton>
          {s.clearable && s.set && (
            <IconButton
              quiet
              label="Clear"
              name={`Clear ${s.label}`}
              onClick={() => onEdit({ kind: "clear" })}
            >
              <IconTrash />
            </IconButton>
          )}
        </span>
      );
  } else if (s.type === "boolean") {
    control = (
      <span className="sg-switch">
        <input
          {...fieldProps}
          type="checkbox"
          checked={value === "true"}
          onChange={(e) =>
            onEdit({ kind: "value", value: String(e.target.checked) })
          }
        />
      </span>
    );
  } else if (s.type === "profile") {
    const names = profileNames.includes(value)
      ? profileNames
      : [value, ...profileNames];
    control = (
      <select
        {...fieldProps}
        className="sg-input"
        value={value}
        onChange={(e) => onEdit({ kind: "value", value: e.target.value })}
      >
        {names.map((n) => (
          <option key={n} value={n}>
            {n}
          </option>
        ))}
      </select>
    );
  } else {
    control = (
      <input
        {...fieldProps}
        className="sg-input"
        type="text"
        inputMode={s.type === "integer" ? "numeric" : undefined}
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        value={value}
        onChange={(e) => onEdit({ kind: "value", value: e.target.value })}
      />
    );
  }

  const hasControl = editable && (!s.secret || edit?.kind === "replace");

  return (
    <li className="sg-row" data-source={s.source}>
      <div className="sg-text">
        <div className="sg-heading">
          {hasControl ? (
            <label className="sg-label" htmlFor={id}>
              {s.label}
            </label>
          ) : (
            <span className="sg-label">{s.label}</span>
          )}
          {s.source !== "default" && (
            <Tip
              glyph
              text={
                s.source === "env"
                  ? `Set by the server (${s.envVar})`
                  : SOURCE_WORD[s.source]
              }
            >
              <button type="button" className="sg-source">
                {s.source === "env" ? <IconLock /> : <IconFile />}
              </button>
            </Tip>
          )}
        </div>
        {info && (
          <p id={descId} className="sg-desc">
            {info}
          </p>
        )}
      </div>
      <div className="sg-ctl">
        {control}
        {editable && s.source === "saved" && (
          <IconButton
            quiet
            label="Revert"
            name={`Revert ${s.label}`}
            aria-disabled={busy}
            onClick={() => !busy && onRevert()}
          >
            <IconUndo />
          </IconButton>
        )}
      </div>
      {error && (
        <p id={errId} className="sg-err">
          {error}
        </p>
      )}
    </li>
  );
}
