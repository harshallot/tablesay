"use client";
// Surprise me: a short, varied deck for one phone. Right shortlists, left passes for this round.
// Nothing here adds to the order or calls the network.
import { useEffect, useMemo, useRef, useState } from "react";
import { DISH_BY_ID, SPICE_LABEL, type Dish } from "@/data/menu";
import { suitsLabel, type Party } from "@/lib/party";
import { eligible, varied, type RoundCourse } from "@/lib/candidates";
import { nextDeckRound, react, roundReactions, undoReaction, useTable } from "@/lib/table";
import { CRAVING_ART } from "./icons";
import { DietMark, money } from "./marks";
import { Photo, photoFor } from "./Photo";

const DECK = 6;

function craving(d: Dish): [string, string] {
  if (d.textures.some((t) => /grilled|smoky|tandoor|roasted|charred/.test(t))) return ["tandoor", "Tandoor se?"];
  if (d.textures.some((t) => /crispy|crunchy|fried/.test(t))) return ["crispy", "Something crispy?"];
  if (d.spice === "mild" || d.spice === "none" || d.textures.includes("mild") || d.textures.includes("creamy")) return ["mild", "Something mild?"];
  return ["any", "Something new?"];
}

function suits(d: Dish, p: Party): string {
  const who = suitsLabel(d, p);
  const prep = [
    p.jain > 0 && d.jain === "yes" ? "On the Jain menu" : "",
    p.vegan > 0 && d.vegan === "on_request" ? "vegan on request" : "",
  ].filter(Boolean);
  return prep.length ? `${who} · ${prep.join(", ")}` : who;
}

const reduced = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

export default function SurpriseMe({ onClose, onPlan }: { onClose: () => void; onPlan: () => void }) {
  const table = useTable();
  const [course, setCourse] = useState<RoundCourse>(table.party.course === "mains" ? "mains" : "starters");
  const [batch, setBatch] = useState(0);
  const [dx, setDx] = useState(0);
  const [leaving, setLeaving] = useState<"like" | "pass" | null>(null);
  const start = useRef<{ x: number; y: number; t: number; id: number; horizontal: boolean | null } | null>(null);
  const headRef = useRef<HTMLButtonElement>(null);

  const seen = useMemo(() => new Set(roundReactions(table).map((r) => r.dishId)), [table]);
  // The batch is chosen when the deck opens or the course changes, so undo brings back the same card.
  const deck = useMemo(() => {
    const pool = eligible(table.party, course).filter((d) => !seen.has(d.id));
    return varied(pool, table.party, DECK, { photos: true }).map((d) => d.id);
  }, [course, batch, table.deckRound]); // eslint-disable-line react-hooks/exhaustive-deps
  const reactions = roundReactions(table);
  const decided = new Map(reactions.map((r) => [r.dishId, r.value]));
  const current = deck.find((id) => !decided.has(id));
  const next = deck.filter((id) => !decided.has(id))[1];
  const likes = deck.filter((id) => decided.get(id) === "like");
  const allLikes = table.shortlist.filter((id) => DISH_BY_ID[id]);

  useEffect(() => headRef.current?.focus(), []);

  const decide = (value: "like" | "pass") => {
    if (!current || leaving) return;
    if (reduced()) {
      react(current, value);
      setDx(0);
      return;
    }
    setLeaving(value);
    setDx(value === "like" ? 480 : -480);
    setTimeout(() => {
      react(current, value);
      setLeaving(null);
      setDx(0);
    }, 180);
  };
  const back = () => {
    if (leaving) return;
    undoReaction();
  };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === "ArrowRight") decide("like");
      else if (e.key === "ArrowLeft") decide("pass");
      else if (e.key === "Backspace" || (e.key === "z" && (e.metaKey || e.ctrlKey))) back();
      else if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  const onDown = (e: React.PointerEvent) => {
    if (leaving) return;
    start.current = { x: e.clientX, y: e.clientY, t: Date.now(), id: e.pointerId, horizontal: null };
  };
  const onMove = (e: React.PointerEvent) => {
    const s = start.current;
    if (!s || s.id !== e.pointerId) return;
    const mx = e.clientX - s.x;
    const my = e.clientY - s.y;
    if (s.horizontal === null && Math.abs(mx) + Math.abs(my) > 8) {
      s.horizontal = Math.abs(mx) > Math.abs(my);
      if (s.horizontal) (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    }
    if (s.horizontal) setDx(mx); // vertical drags are left to the page scroll
  };
  const onUp = (e: React.PointerEvent) => {
    const s = start.current;
    start.current = null;
    if (!s || !s.horizontal) return;
    const mx = e.clientX - s.x;
    const fast = Math.abs(mx) / Math.max(1, Date.now() - s.t) > 0.6;
    if (mx > 90 || (fast && mx > 30)) decide("like");
    else if (mx < -90 || (fast && mx < -30)) decide("pass");
    else setDx(0);
  };

  const card = (id: string, top: boolean) => {
    const d = DISH_BY_ID[id];
    const [art, prompt] = craving(d);
    const fallback = (
      <div className="prompt-art" aria-hidden="true">
        {CRAVING_ART[art]}
        <span>{prompt}</span>
      </div>
    );
    const rot = top ? dx / 18 : 0;
    return (
      <div
        key={id}
        className={`card-swipe ${top ? "" : "under"}`}
        style={top ? { transform: `translateX(${dx}px) rotate(${rot}deg)`, transition: start.current ? "none" : "transform 0.18s ease-out" } : undefined}
        aria-hidden={!top}
        {...(top ? { onPointerDown: onDown, onPointerMove: onMove, onPointerUp: onUp, onPointerCancel: () => { start.current = null; setDx(0); } } : {})}
      >
        {top && dx > 40 && <span className="stamp yes">Sounds good</span>}
        {top && dx < -40 && <span className="stamp no">Not today</span>}
        {photoFor(d.id) ? <div style={{ flex: "1 1 52%", minHeight: 0, display: "flex", flexDirection: "column" }}><Photo dishId={d.id} name={d.name} eager={top} fallback={fallback} /></div> : fallback}
        <div className="card-body">
          <h3 style={{ display: "flex", gap: 8, alignItems: "flex-start" }}><DietMark dish={d} /> {d.name}</h3>
          <div className="small muted" style={{ margin: "4px 0" }}>
            <span className="num">{money(d.price)}</span> · {d.portion}{d.spice !== "n/a" ? ` · ${SPICE_LABEL[d.spice]}` : ""}
          </div>
          <p className="small" style={{ margin: "4px 0" }}>{d.desc.split(/(?<=\.)\s/)[0]}</p>
          <p className="tiny muted" style={{ margin: 0 }}>{suits(d, table.party)}</p>
        </div>
      </div>
    );
  };

  return (
    <div className="sheet-backdrop">
      <div className="sheet full" role="dialog" aria-modal="true" aria-labelledby="kb-title">
        <div className="sheet-head">
          <h2 id="kb-title">Surprise me</h2>
          <button ref={headRef} className="link" onClick={onClose}>Close</button>
        </div>
        <div className="chips" role="group" aria-label="Course" style={{ marginBottom: 8 }}>
          {(["starters", "mains", "desserts"] as const).map((c) => (
            <button key={c} className="chip" aria-pressed={course === c} onClick={() => setCourse(c)}>{c[0].toUpperCase() + c.slice(1)}</button>
          ))}
        </div>

        {likes.length >= 2 && current && (
          <div className="nudge">
            <strong>Build a round from these?</strong>
            <button className="primary" onClick={onPlan}>Plan it</button>
          </div>
        )}

        {current ? (
          <>
            <div className="deck" aria-live="polite">
              {next && card(next, false)}
              {card(current, true)}
            </div>
            <p className="sr-only">Card {deck.indexOf(current) + 1} of {deck.length}. Swipe right or press the right arrow to shortlist, left to pass.</p>
            <div className="deck-actions">
              <button className="secondary" onClick={() => decide("pass")}>Not today</button>
              <button className="link" onClick={back} disabled={!reactions.length}>Undo</button>
              <button className="primary" onClick={() => decide("like")}>Sounds good</button>
            </div>
            <p className="tiny muted" style={{ textAlign: "center" }}>Sounds good saves it as an idea. Nothing is ordered until you add it.</p>
          </>
        ) : (
          <div className="question" style={{ marginTop: 12 }}>
            <h3>{deck.length ? "That's this batch." : "Nothing left to show for this course."}</h3>
            <p className="small">{allLikes.length ? `${allLikes.length} ${allLikes.length === 1 ? "idea" : "ideas"} saved.` : "No likes yet. Passes only count for this round."}</p>
            <div className="chips">
              {allLikes.length > 0 && <button className="chip" onClick={onPlan}>Plan from my likes</button>}
              <button className="chip" onClick={() => setBatch((b) => b + 1)} disabled={!deck.length}>Another batch</button>
              <button className="chip" onClick={() => { nextDeckRound(); setBatch((b) => b + 1); }}>Start over</button>
            </div>
            {!deck.length && reactions.length > 0 && <p className="tiny muted">Start over brings back the dishes you passed.</p>}
          </div>
        )}
        <button className="link wide" onClick={onPlan}>You choose</button>
      </div>
    </div>
  );
}
