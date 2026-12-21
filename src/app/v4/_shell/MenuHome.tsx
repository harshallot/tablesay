import { useEffect, useRef, useState } from "react";
import { DISH_BY_ID, MENU, isVeg, jainOk, type Dish } from "@/data/menu";
import { FAVOURITES } from "@/data/menu-home";
import { addFromMenu, favouriteLine, homeAction, type Outcome } from "@/lib/meal/dispatch";
import { eligible } from "@/lib/meal/policy";
import { WaiterVoiceFace, type VoiceControls } from "@/lib/meal/openui/WaiterVoice";
import type { Meal } from "@/lib/meal/types";
import { createTablesayPad } from "@/lib/pad/notepad";
import { BottomSheet } from "./BottomSheet";
import { padEnergy } from "./useRecorder";

const cover = createTablesayPad().idle(0);
const filters = [
  { id: "veg", label: "Veg", matches: isVeg },
  { id: "jain", label: "Jain", matches: jainOk },
  { id: "mild", label: "Mild", matches: (d: Dish) => d.spice === "none" || d.spice === "mild" },
  { id: "under_200", label: "Under ₹200", matches: (d: Dish) => d.price < 200 },
];

export function MenuHome({ meal, voice, state, focusInput, after, onPlan, browse = false, setBrowse }: {
  meal: Meal; voice: VoiceControls; state: "idle" | "listening" | "thinking";
  browse?: boolean; setBrowse?: (open: boolean) => void;
  focusInput: () => void; after: (o: Outcome) => void; onPlan: () => void;
}) {
  const [active, setActive] = useState<string[]>([]);
  const padButton = useRef<HTMLButtonElement>(null);
  const pad = useRef<ReturnType<typeof createTablesayPad> | null>(null);
  pad.current ??= createTablesayPad();
  const listened = useRef(0);
  // Real mic level from the recorder's stream (the feed Pad.tsx used); null until a frame
  // arrives, which is the pad's 0.6 fallback. A ref, so level frames never re-render.
  const micRms = useRef<number | null>(null);
  const subscribeLevel = voice.subscribeLevel;
  useEffect(() => {
    if (!subscribeLevel) return;
    return subscribeLevel((rms) => { micRms.current = rms; });
  }, [subscribeLevel]);
  // The pad drifts while idle, flips and writes while listening, then tears its
  // page away while thinking. Reduced motion keeps the still cover.
  useEffect(() => {
    const el = padButton.current;
    const art = pad.current;
    if (!el || !art) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      el.innerHTML = art.idle(0);
      return;
    }
    if (state === "idle") { art.reset(); listened.current = 0; micRms.current = null; }
    let raf = 0;
    const start = performance.now();
    let last = start;
    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const t = (now - start) / 1000;
      if (state === "listening") listened.current = t;
      el.innerHTML = state === "idle" ? art.idle(t)
        : state === "listening" ? art.listen(t, dt, padEnergy(micRms.current))
        : art.exit(listened.current || 0.7, t);
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [state]);
  const matches = (d: Dish) => eligible(d, [], meal, { purpose: "suggest" }).ok &&
    filters.every((f) => !active.includes(f.id) || f.matches(d));
  const dishes = browse ? MENU.filter(matches) : [];
  const filterButtons = (
    <div className="home-filters">
      {filters.map(({ id, label }) => {
        const on = active.includes(id);
        return <button type="button" key={id} data-action={`home_filter_${id}`} data-state={on ? "selected" : "available"}
          aria-pressed={on} onClick={() => {
            setActive(on ? active.filter((key) => key !== id) : [...active, id]);
            setBrowse?.(true);
          }}>{label}</button>;
      })}
    </div>
  );
  return (
    <section className="menu-home" data-state={state} aria-label="Menu home">
      <div className="home-hero">
        <button type="button" ref={padButton} className="home-pad" data-action="home_talk" aria-label="Start talking"
          disabled={state !== "idle"} onClick={voice.onMic} dangerouslySetInnerHTML={{ __html: cover }} />
        <button type="button" className="home-text" data-action="home_type" onClick={focusInput}>
          <strong>Not sure what to order?</strong>
          <span>Ask or type a dish, a budget, who's eating…</span>
        </button>
      </div>
      <div className="home-greeting">
        <WaiterVoiceFace {...voice} state="idle" message="Hello! I'm Tablesay. Tell me who is eating and what you feel like." />
      </div>
      <button type="button" className="home-plan" data-action="home_plan" onClick={onPlan}>Plan a round</button>
      {filterButtons}
      <ul className="home-favourites" aria-label="Favourites">
        {FAVOURITES.map(({ key, dishId }) => {
          const d = DISH_BY_ID[dishId];
          if (!d || !matches(d)) return null;
          const qty = favouriteLine(meal, dishId)?.qty ?? 0;
          const dec = `home_${key}_dec`;
          const inc = `home_${key}_inc`;
          return <li key={key} className="home-favourite" data-state={qty ? "added" : "idle"}>
            <span className="home-favourite-name">{d.name} · ₹{d.price}</span>
            <button type="button" data-action={dec} aria-label={`Remove one ${d.name}`} disabled={!qty} onClick={() => after(homeAction(dec))}>−</button>
            <output key={qty} className="home-count">{qty}</output>
            <button type="button" data-action={inc} aria-label={`Add one ${d.name}`} onClick={() => after(homeAction(inc))}>+</button>
          </li>;
        })}
      </ul>
      <button type="button" className="home-browse-btn" data-action="home_browse" aria-expanded={browse} aria-haspopup="dialog" onClick={() => setBrowse?.(!browse)}>
        {browse ? "Close menu" : "Browse menu"}
      </button>
      {browse && <BottomSheet kind="menu" onClose={() => setBrowse?.(false)}>
        <div className="v4-sheet-head">
          <h2>Menu</h2>
          <button type="button" onClick={() => setBrowse?.(false)}>Close</button>
        </div>
        {filterButtons}
        <ul className="home-browse" data-state={dishes.length ? "results" : "empty"}>
          {!dishes.length && <li>No dishes match these filters.</li>}
          {dishes.map((d) => <li key={d.id}><span className="home-browse-name">{d.name} · ₹{d.price}</span>
            <button type="button" data-action={`home_add_${d.id}`} aria-label={`Add ${d.name}`} onClick={() => after(addFromMenu(d.id))}>Add</button>
          </li>)}
        </ul>
      </BottomSheet>}
    </section>
  );
}
