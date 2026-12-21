import { useState } from "react";
import { DISH_BY_ID, MENU, isVeg, jainOk, type Dish } from "@/data/menu";
import { FAVOURITES } from "@/data/menu-home";
import { addFromMenu, favouriteLine, homeAction, type Outcome } from "@/lib/meal/dispatch";
import { eligible } from "@/lib/meal/policy";
import { WaiterVoiceFace, type VoiceControls } from "@/lib/meal/openui/WaiterVoice";
import type { Meal } from "@/lib/meal/types";
import { createTablesayPad } from "@/lib/pad/notepad";

const cover = createTablesayPad().idle(0);
const filters = [
  { id: "veg", label: "Veg", matches: isVeg },
  { id: "jain", label: "Jain", matches: jainOk },
  { id: "mild", label: "Mild", matches: (d: Dish) => d.spice === "none" || d.spice === "mild" },
  { id: "under_200", label: "Under ₹200", matches: (d: Dish) => d.price < 200 },
];

export function MenuHome({ meal, voice, state, focusInput, after, onPlan }: {
  meal: Meal; voice: VoiceControls; state: "idle" | "listening" | "thinking";
  focusInput: () => void; after: (o: Outcome) => void; onPlan: () => void;
}) {
  const [active, setActive] = useState<string[]>([]);
  const [browse, setBrowse] = useState(false);
  const matches = (d: Dish) => eligible(d, [], meal, { purpose: "suggest" }).ok &&
    filters.every((f) => !active.includes(f.id) || f.matches(d));
  const dishes = browse ? MENU.filter(matches) : [];
  return (
    <section className="menu-home" data-state={state} aria-label="Menu home">
      <div className="home-hero">
        <button type="button" className="home-pad" data-action="home_talk" aria-label="Start talking"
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
      <div className="home-filters">
        {filters.map(({ id, label }) => {
          const on = active.includes(id);
          return <button type="button" key={id} data-action={`home_filter_${id}`} data-state={on ? "selected" : "available"}
            aria-pressed={on} onClick={() => {
              setActive(on ? active.filter((key) => key !== id) : [...active, id]);
              setBrowse(true);
            }}>{label}</button>;
        })}
      </div>
      <ul className="home-favourites" aria-label="Favourites">
        {FAVOURITES.map(({ key, dishId }) => {
          const d = DISH_BY_ID[dishId];
          if (!d || !matches(d)) return null;
          const qty = favouriteLine(meal, dishId)?.qty ?? 0;
          const dec = `home_${key}_dec`;
          const inc = `home_${key}_inc`;
          return <li key={key} className="home-favourite" data-state={qty ? "added" : "idle"}>
            <span>{d.name} · ₹{d.price}</span>
            <button type="button" data-action={dec} aria-label={`Remove one ${d.name}`} disabled={!qty} onClick={() => after(homeAction(dec))}>−</button>
            <output>{qty}</output>
            <button type="button" data-action={inc} aria-label={`Add one ${d.name}`} onClick={() => after(homeAction(inc))}>+</button>
          </li>;
        })}
      </ul>
      <button type="button" data-action="home_browse" aria-expanded={browse} onClick={() => setBrowse(!browse)}>
        {browse ? "Close menu" : "Browse menu"}
      </button>
      {browse && <ul className="home-browse" data-state={dishes.length ? "results" : "empty"}>
        {!dishes.length && <li>No dishes match these filters.</li>}
        {dishes.map((d) => <li key={d.id}>{d.name} · ₹{d.price}
          <button type="button" data-action={`home_add_${d.id}`} aria-label={`Add ${d.name}`} onClick={() => after(addFromMenu(d.id))}>Add</button>
        </li>)}
      </ul>}
    </section>
  );
}
