import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Api } from "./api/client";
import type { CastMember, Person, TitleSummary } from "./api/types";
import { Art } from "./Art";
import { Cell } from "./Cell";
import { Face } from "./About";
import { Sk, Say } from "./Skeleton";
import { ErrorState } from "./State";
import { usePageTitle } from "./pageTitle";
import { IconClose } from "./icons";
import { BackBar } from "./TitleParts";
import { useEscape } from "./useEscape";
import "./person.css";
import { Tip } from "./Tip";
import { failed } from "./failure";

type Load =
  | { status: "loading" }
  | { status: "ok"; person: Person }
  | { status: "error"; message: string };

// The last people shown, so stepping back from a title opened here finds the filmography in place (and its poster to morph into) rather than a skeleton.
const shownPeople = new Map<number, Person>();
const MAX_SHOWN = 10;
// Set while a title opened from the filmography takes over, which hands focus back to its own poster when it closes.
let toTitle = false;

interface Props {
  api: Api;
  id: number;
  // What the cast list already knew, so the name and photo show while the rest loads.
  seed?: CastMember;
  onClose: () => void;
  onOpenTitle: (t: TitleSummary, list: TitleSummary[], scope: string) => void;
}

const dateFmt = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
const dayOf = (iso: string) => dateFmt.format(new Date(`${iso}T00:00:00Z`));

function yearsBetween(from: string, to: Date) {
  const born = new Date(`${from}T00:00:00Z`);
  let age = to.getUTCFullYear() - born.getUTCFullYear();
  const m = to.getUTCMonth() - born.getUTCMonth();
  if (m < 0 || (m === 0 && to.getUTCDate() < born.getUTCDate())) age--;
  return age;
}

function factsOf(p: Person) {
  const parts: string[] = [];
  if (p.knownFor) parts.push(p.knownFor);
  if (p.birthday && p.deathday)
    parts.push(
      `${dayOf(p.birthday)} – ${dayOf(p.deathday)} (aged ${yearsBetween(p.birthday, new Date(`${p.deathday}T00:00:00Z`))})`,
    );
  else if (p.birthday)
    parts.push(
      `Born ${dayOf(p.birthday)} (age ${yearsBetween(p.birthday, new Date())})`,
    );
  if (p.placeOfBirth) parts.push(p.placeOfBirth);
  return parts.join(" · ");
}

export function PersonScreen({ api, id, seed, onClose, onOpenTitle }: Props) {
  const [load, setLoad] = useState<Load>(() => {
    const kept = shownPeople.get(id);
    return kept ? { status: "ok", person: kept } : { status: "loading" };
  });
  const [round, setRound] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const sentinel = useRef<HTMLDivElement>(null);
  const [scrolled, setScrolled] = useState(false);
  const [bioOpen, setBioOpen] = useState(false);
  const moreButton = useRef<HTMLButtonElement>(null);

  useEscape(true, onClose);

  useEffect(() => {
    const ctl = new AbortController();
    api.person(id, ctl.signal).then(
      (person) => {
        if (ctl.signal.aborted) return;
        shownPeople.delete(id);
        shownPeople.set(id, person);
        if (shownPeople.size > MAX_SHOWN)
          shownPeople.delete(shownPeople.keys().next().value!);
        setLoad({ status: "ok", person });
      },
      (e) =>
        !ctl.signal.aborted &&
        !(e instanceof DOMException && e.name === "AbortError") &&
        setLoad((prev) =>
          prev.status === "ok"
            ? prev
            : {
                status: "error",
                message: failed(
                  e,
                  "Couldn’t load this person. Go back and try again.",
                ),
              },
        ),
    );
    return () => ctl.abort();
  }, [api, id, round]);

  useEffect(() => {
    const opener = document.activeElement;
    toTitle = false;
    root.current?.focus({ preventScroll: true });
    return () => {
      if (!toTitle && opener instanceof HTMLElement && opener.isConnected)
        opener.focus({ preventScroll: true });
    };
  }, [id]);

  useEffect(() => {
    const el = sentinel.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      ([e]) => setScrolled(!e.isIntersecting),
      { root: root.current, threshold: 0 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [load.status]);

  const person = load.status === "ok" ? load.person : null;
  const name = person?.name ?? seed?.name ?? "";
  const photo = person ?? (seed && { ...seed, name: seed.name });
  const titles = person?.credits.map((c) => c.title) ?? [];
  const backdrop = person?.credits.find((c) => c.title.backdropPath)?.title;
  const scope = `person-${id}`;
  usePageTitle(name);

  return (
    <div
      className="ts ps"
      ref={root}
      role="main"
      tabIndex={-1}
      data-landing=""
      aria-labelledby={name ? "ps-h1" : undefined}
      aria-label={name ? undefined : "Loading"}
    >
      <BackBar title={name} solid={scrolled || !backdrop} onClose={onClose} />
      <div className="ts-hero">
        <div className="ts-backdrop" aria-hidden="true">
          {backdrop && (
            <Art
              src={api.imageUrl(backdrop.backdropPath)}
              title=""
              year={backdrop.year}
              sizes="100vw"
              eager
            />
          )}
        </div>
        <div className="ts-hero-in">
          <span className="ts-poster ps-photo">
            {photo ? (
              <Face
                api={api}
                person={{
                  personId: id,
                  name: photo.name,
                  character: "",
                  profilePath: photo.profilePath,
                }}
                eager
              />
            ) : (
              <Sk shape="poster" />
            )}
          </span>
          <div className="ts-info">
            {name ? (
              <h1 id="ps-h1">{name}</h1>
            ) : (
              <Sk shape="head" width="min(360px, 90%)" />
            )}
            {person ? (
              <>
                {factsOf(person) && (
                  <p className="ts-facts">{factsOf(person)}</p>
                )}
                {person.biography && (
                  <BioLead
                    text={person.biography}
                    opener={moreButton}
                    onMore={() => setBioOpen(true)}
                  />
                )}
              </>
            ) : (
              load.status === "loading" && (
                <div aria-hidden="true">
                  <Sk shape="line" width={220} />
                  <Sk shape="line" width="min(560px, 100%)" />
                  <Sk shape="line" width="min(520px, 95%)" />
                  <Sk shape="line" width="min(480px, 80%)" />
                </div>
              )
            )}
          </div>
        </div>
      </div>
      <div ref={sentinel} className="ts-sentinel" aria-hidden="true" />

      <div className="ts-body">
        {load.status === "loading" && (
          <div className="sk-stack" aria-busy="true">
            <Say>Loading</Say>
            <ul className="ps-grid" aria-hidden="true">
              {Array.from({ length: 12 }, (_, i) => (
                <li key={i}>
                  <Sk shape="poster" />
                </li>
              ))}
            </ul>
          </div>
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
        {person && (
          <section className="ts-sec" aria-labelledby="ps-known">
            <div className="ts-sec-head">
              <h2 id="ps-known">Known for</h2>
              {person.credits.length > 0 && (
                <span className="ps-count">
                  {person.credits.length}{" "}
                  {person.credits.length === 1 ? "title" : "titles"}, best rated
                  first
                </span>
              )}
            </div>
            {person.credits.length === 0 ? (
              <p className="ts-hint">
                TMDB lists no movies or series for them.
              </p>
            ) : (
              <ul className="ps-grid" data-list={scope}>
                {person.credits.map((c) => (
                  <li key={c.title.id}>
                    <Cell
                      api={api}
                      title={c.title}
                      markOwned
                      note={[c.character, c.score?.toFixed(1)]
                        .filter(Boolean)
                        .join(" · ")}
                      onSelect={(t) => {
                        toTitle = true;
                        onOpenTitle(t, titles, scope);
                      }}
                    />
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </div>
      {bioOpen && person?.biography && (
        <BioModal
          name={person.name}
          text={person.biography}
          art={backdrop?.backdropPath && api.imageUrl(backdrop.backdropPath)}
          page={root}
          opener={moreButton}
          onClose={() => setBioOpen(false)}
        />
      )}
    </div>
  );
}

function paragraphs(text: string) {
  return text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
}

function BioLead({
  text,
  onMore,
  opener,
}: {
  text: string;
  onMore: () => void;
  opener: React.Ref<HTMLButtonElement>;
}) {
  const [long, setLong] = useState(false);
  const p = useRef<HTMLParagraphElement>(null);
  const [first, ...rest] = paragraphs(text);
  useLayoutEffect(() => {
    const el = p.current;
    setLong(rest.length > 0 || (!!el && el.scrollHeight > el.clientHeight + 1));
  }, [text, rest.length]);
  return (
    <div className="ps-bio-wrap">
      <p ref={p} className="ts-overview ps-bio">
        {first}
      </p>
      {long && (
        <button ref={opener} type="button" className="ps-more" onClick={onMore}>
          Read more
        </button>
      )}
    </div>
  );
}

function BioModal({
  name,
  text,
  art,
  page,
  opener,
  onClose,
}: {
  name: string;
  text: string;
  art?: string;
  page: React.RefObject<HTMLElement | null>;
  opener: React.RefObject<HTMLElement | null>;
  onClose: () => void;
}) {
  const close = useRef<HTMLButtonElement>(null);
  useEscape(true, onClose);
  useEffect(() => {
    const el = page.current;
    const back = opener.current;
    el?.setAttribute("inert", "");
    close.current?.focus();
    return () => {
      el?.removeAttribute("inert");
      back?.focus({ preventScroll: true });
    };
  }, [page, opener]);
  return createPortal(
    <div
      className="ts-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ps-bio-h"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        className="ps-bio-box"
        style={
          art
            ? ({ "--ps-art": `url("${art}")` } as React.CSSProperties)
            : undefined
        }
      >
        <div className="ps-bio-head">
          <h2 id="ps-bio-h">About {name}</h2>
          <Tip text="Close biography">
            <button
              ref={close}
              type="button"
              className="ib"
              aria-label="Close biography"
              onClick={onClose}
            >
              <IconClose />
            </button>
          </Tip>
        </div>
        <div className="ps-bio-full" tabIndex={0}>
          {paragraphs(text).map((para, i) => (
            <p key={i}>{para}</p>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
}
