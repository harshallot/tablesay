"use client";
// A solo diner's protein help, inside the same proposal: an optional amount for this meal, two complete meals
// that reach it, then progress and optional priced sides. Every number comes from verified evidence in the
// catalogue; without it the diner gets an honest sentence and ordinary ordering. Nothing here is saved
// except the dishes they choose, through the proposal's one Add button. The goal itself is never stored.
import { useMemo, useState } from "react";
import { coverage, factFor, fmt, groupPicks, mealsFor, progress, readTarget, selectedGrams, sidesFor, type ProteinCatalog } from "@/lib/proteinData";
import { useFillCue } from "@/lib/motion/feedback";
import { money } from "./marks";
import { Biceps } from "./icons";

const PRESETS: { label: string; grams: number }[] = [{ label: "30 g", grams: 30 }, { label: "45 g", grams: 45 }, { label: "60 g+", grams: 60 }];

export function SoloProtein({ catalog, target: said, veg, jain, cap, sel, setSel, onMenu }: {
  catalog: ProteinCatalog;
  target: number | null;
  veg: boolean;
  jain: boolean;
  cap: number | null;
  said: string;
  sel: Record<string, number>;
  setSel: (f: (s: Record<string, number>) => Record<string, number>) => void;
  onAdd: (ids: string[]) => void;
  onMenu: () => void;
}) {
  const cov = coverage(catalog);
  const [target, setTarget] = useState<number | null>(said);
  const [skip, setSkip] = useState(false);
  const [other, setOther] = useState(false);
  const [otherText, setOtherText] = useState("");
  const [otherBad, setOtherBad] = useState(false);
  const [meal, setMeal] = useState<string[] | null>(null);
  const [side, setSide] = useState<string | null>(null);
  const dish = (id: string) => catalog.dishes.find((d) => d.id === id);

  const lines = Object.entries(sel).map(([dishId, qty]) => ({ dishId, qty }));
  const grams = selectedGrams(catalog, lines);
  const p = target !== null && grams !== null ? progress(grams, target) : null;
  const fillRef = useFillCue(p?.fill ?? 0);
  const result = useMemo(() => (target ? mealsFor(catalog, target, { veg, jain, cap }) : { meals: [], nearest: null }), [catalog, target, veg, jain, cap]);
  const sides = p && meal ? sidesFor(catalog, p.gap, [...meal, ...(side ? [side] : [])].filter((x) => x !== side), { veg, jain }) : [];

  if (cov === "none") {
    return (
      <div className="advice">
        <strong>We don&apos;t have verified high-protein options for this menu yet.</strong>
        <span>You can still browse the full menu and order as usual.</span>
        <button type="button" className="link" onClick={onMenu}>Browse the menu</button>
      </div>
    );
  }
  if (cov === "tags") {
    const ids = groupPicks(catalog, { veg, jain });
    return (
      <ul className="side-list">
        {ids.map((id) => (
          <li key={id}><span><Biceps /> {dish(id)?.name} · High protein</span><b>{money(dish(id)?.price ?? 0)}</b></li>
        ))}
      </ul>
    );
  }

  const chooseMeal = (ids: string[]) => {
    setMeal(ids);
    setSide(null);
    setSel(() => Object.fromEntries(ids.map((id) => [id, 1])));
  };
  /** One side at a time: a new side replaces the last one, the same side again removes it. */
  const toggleSide = (id: string) => {
    setSel((s) => {
      const n = { ...s };
      if (side) delete n[side];
      if (side !== id) n[id] = 1;
      return n;
    });
    setSide(side === id ? null : id);
  };

  if (target === null && !skip) {
    return (
      <div className="goal" role="group" aria-labelledby="goal-q">
        <p id="goal-q" className="goal-q">How much protein? <span className="tiny muted">For this meal</span></p>
        <div className="pills">
          {PRESETS.map((x) => <button key={x.label} type="button" className="chip" onClick={() => setTarget(x.grams)}>{x.label}</button>)}
          <button type="button" className="chip" aria-expanded={other} onClick={() => setOther(true)}>Other</button>
        </div>
        {other && (
          <form className="goal-other" onSubmit={(e) => { e.preventDefault(); const n = readTarget(otherText); if (n === null) setOtherBad(true); else { setOtherBad(false); setTarget(n); } }}>
            <label htmlFor="goal-other">Grams of protein</label>
            <input id="goal-other" className="text" inputMode="decimal" value={otherText} onChange={(e) => setOtherText(e.target.value)} aria-invalid={otherBad} />
            <button type="submit" className="btn-type btn-small">Use</button>
            {otherBad && <p className="tiny" role="alert">Enter a number of grams above zero.</p>}
          </form>
        )}
        <button type="button" className="link" onClick={() => setSkip(true)}>Browse without a target</button>
      </div>
    );
  }

  if (target === null) {
    // No target: verified amounts per dish, no bar and no percentage.
    const ids = catalog.dishes.filter((d) => d.available && d.course === "main" && factFor(catalog, d.id) && (!veg || d.veg === "yes")).slice(0, 4).map((d) => d.id);
    return (
      <ul className="side-list">
        {ids.map((id) => { const f = factFor(catalog, id)!; return <li key={id}><span><Biceps /> {dish(id)?.name} · {fmt(f.grams)} g / {f.basis === "serving" ? "serving" : "plate"}</span><b>{money(dish(id)?.price ?? 0)}</b></li>; })}
      </ul>
    );
  }

  return (
    <div className="solo">
      <p className="goal-set"><Biceps /> Goal for this meal: {fmt(target)} g <button type="button" className="link small" onClick={() => { setTarget(null); setMeal(null); setSide(null); setSel(() => ({})); }}>Change</button></p>
      {result.meals.length ? (
        <div className="pair">
          {result.meals.map((m) => {
            const on = meal?.join() === m.ids.join();
            return (
              <article key={m.ids.join()} className={on ? "pair-card picked" : "pair-card"}>
                <h3>{m.ids.map((id) => dish(id)?.name).join(" + ")}</h3>
                <p className="protein-label"><Biceps /> {fmt(m.grams)} g protein</p>
                <p className="pair-price">{money(m.price)}</p>
                <button type="button" className="pick" aria-pressed={on} onClick={() => chooseMeal(m.ids)}>{on ? "Chosen" : "Choose meal"}</button>
              </article>
            );
          })}
        </div>
      ) : (
        <div className="advice">
          <strong>No full meal here reaches {fmt(target)} g{cap ? ` within ${money(cap)}` : ""}.</strong>
          {result.nearest && <span>The closest is {result.nearest.ids.map((id) => dish(id)?.name).join(" + ")}: {fmt(result.nearest.grams)} g for {money(result.nearest.price)}.</span>}
        </div>
      )}
      {p && meal && (
        <div className="meter" aria-live="polite">
          <p className="meter-text">
            <b>{fmt(p.grams)} g</b> of {fmt(target)} g · {p.met ? (p.over ? `${fmt(p.over)} g over` : "target met") : `${fmt(p.gap)} g to go`}
          </p>
          <span className="meter-bar" role="meter" aria-label="Protein for this meal" aria-valuemin={0} aria-valuemax={target} aria-valuenow={p.grams} aria-valuetext={`${fmt(p.grams)} grams of ${fmt(target)}`}>
            <span className="ms-fill" ref={fillRef} />
          </span>
          {(sides.length > 0 || side) && (
            <ul className="sides" aria-label="Optional sides">
              {[...new Set([...(side ? [side] : []), ...(p.met ? [] : sides)])].map((id) => {
                const f = factFor(catalog, id);
                const on = side === id;
                return (
                  <li key={id}>
                    <button type="button" className={on ? "chip on" : "chip"} aria-pressed={on} onClick={() => toggleSide(id)}>
                      {on ? "Remove" : "+"} {dish(id)?.name}{f ? ` · ${fmt(f.grams)} g` : ""} · {money(dish(id)?.price ?? 0)}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
