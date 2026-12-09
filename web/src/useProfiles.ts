import { useEffect, useState } from "react";
import type { Api } from "./api/client";
import type { Profiles } from "./api/types";
import { failed } from "./failure";

// The picker is an extra: when the profiles cannot be had, the screen works without it.
export function useProfiles(api: Api): Profiles | null {
  const [profiles, setProfiles] = useState<Profiles | null>(null);
  useEffect(() => {
    const ctl = new AbortController();
    api.profiles(ctl.signal).then(
      (p) => !ctl.signal.aborted && setProfiles(p),
      () => {},
    );
    return () => ctl.abort();
  }, [api]);
  return profiles;
}

export type ProfileList =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ok"; profiles: Profiles };

// The Settings editor needs the profiles as a result it can refresh, not an extra it can do without.
export function useProfileList(api: Api) {
  const [round, setRound] = useState(0);
  const [list, setList] = useState<ProfileList>({ status: "loading" });
  useEffect(() => {
    const ctl = new AbortController();
    api.profiles(ctl.signal).then(
      (profiles) => !ctl.signal.aborted && setList({ status: "ok", profiles }),
      (e) =>
        !ctl.signal.aborted &&
        setList({
          status: "error",
          message: failed(e, "Couldn’t load profiles. Try again."),
        }),
    );
    return () => ctl.abort();
  }, [api, round]);
  // A list already shown stays on screen while it is read again, so an open editor is not lost.
  const reload = () => {
    setList((l) => (l.status === "ok" ? l : { status: "loading" }));
    setRound((n) => n + 1);
  };
  return { list, setList, reload };
}
