"use client";
import { useMemo, useState } from "react";
import { COURSE_LABEL, COURSE_ORDER, MENU, type Dish } from "@/data/menu";
import { DietMark, Spice, rupees } from "@/lib/library";
import { suits, type Party } from "@/lib/party";

type Filter = "veg" | "jain" | "vegan" | "kid" | "mild" | "under300";
const FILTERS: [Filter, string][] = [["veg", "Veg"], ["jain", "Jain"], ["vegan", "Vegan"], ["kid", "Kid-friendly"], ["mild", "Mild"], ["under300", "Under ₹300"]];

/** The plain menu, filtered entirely in the browser. No AI, no cost. */
export function Browse({ party, onAdd }: { party: Party; onAdd: (d: Dish) => void }) {
  const [on, setOn] = useState<Set<Filter>>(new Set());
  const [added, setAdded] = useState<string | null>(null);
  const toggle = (f: Filter) => setOn((s) => { const n = new Set(s); if (n.has(f)) n.delete(f); else n.add(f); return n; });
  const list = useMemo(() => MENU.filter((d) => {
    if (on.has("veg") && !suits(d, "veg")) return false;
    if (on.has("jain") && !suits(d, "jain")) return false;
    if (on.has("vegan") && !suits(d, "vegan")) return false;
    if (on.has("kid") && !suits(d, "kid")) return false;
    if (on.has("mild") && d.spice > 1) return false;
    if (on.has("under300") && d.price >= 300) return false;
    return true;
  }), [on]);
  return (
    <div className="browse">
      <div className="chips">{FILTERS.map(([f, label]) => <button key={f} className={`chip ${on.has(f) ? "on" : ""}`} onClick={() => toggle(f)} aria-pressed={on.has(f)}>{label}</button>)}</div>
      {COURSE_ORDER.map((c) => {
        const dishes = list.filter((d) => d.course === c);
        if (!dishes.length) return null;
        return (
          <section key={c} className="course">
            <h3>{COURSE_LABEL[c]}</h3>
            {dishes.map((d) => {
              const flagged = d.allergens.filter((a) => party.avoid.includes(a));
              return (
                <div key={d.id} className="pick">
                  <div className="pick-main">
                    <div className="pick-title"><DietMark dish={d} /><span className="pick-name">{d.name}</span>{d.signature && <span className="badge">House</span>}<Spice level={d.spice} /></div>
                    <div className="pick-why">{d.desc}</div>
                    <div className="tags">
                      {d.jain && d.diet === "veg" && <span className="tag">Jain on request</span>}
                      {d.vegan && d.diet === "veg" && <span className="tag">Vegan</span>}
                      {d.allergens.length > 0 && <span className={`tag ${flagged.length ? "alert" : "ghost"}`}>Has {d.allergens.join(", ")}</span>}
                    </div>
                  </div>
                  <div className="pick-side">
                    <div className="price">{rupees(d.price)}</div>
                    <button className="add" onClick={() => { onAdd(d); setAdded(d.id); setTimeout(() => setAdded(null), 1200); }}>{added === d.id ? "Added" : "Add"}</button>
                  </div>
                </div>
              );
            })}
          </section>
        );
      })}
    </div>
  );
}
