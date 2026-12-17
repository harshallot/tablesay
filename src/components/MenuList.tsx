"use client";
// The text menu: search, filters, a compact jump bar and sections. Only open sections mount rows.
import { memo, useDeferredValue, useMemo, useState } from "react";
import { MENU, SECTIONS, jainOk, rowDetail, searchDishes, veganOk, type Dish } from "@/data/menu";
import { addDish, getTable, toggleShortlist, undo, useTable, type Prep } from "@/lib/table";
import { showToast } from "@/lib/toast";
import { useStrings } from "@/lib/useLang";
import { DietMark, Heat, money } from "./marks";
import { Heart, Search } from "./icons";

type Filter = "veg" | "jain" | "vegan" | "mild" | "saved";
const FILTERS: Filter[] = ["veg", "jain", "vegan", "mild", "saved"];

const BY_SECTION = new Map<string, Dish[]>(SECTIONS.map((s) => [s, MENU.filter((d) => d.category === s)]));

function passes(d: Dish, f: Set<Filter>, saved: string[]) {
  if (f.has("veg") && d.veg !== "yes") return false;
  if (f.has("jain") && !jainOk(d)) return false;
  if (f.has("vegan") && !veganOk(d)) return false;
  if (f.has("mild") && (d.spice === "medium" || d.spice === "hot")) return false;
  if (f.has("saved") && !saved.includes(d.id)) return false;
  return true;
}

export function add(d: Dish, prep: Prep | null = null) {
  if (!addDish(d.id, 1, null, prep)) return;
  const how = prep === "jain" ? " · Jain preparation" : prep === "vegan" ? " · vegan preparation" : "";
  showToast(d.alcohol ? `${d.name} added to the bar tally` : `${d.name} added${how}`, () => undo());
}

/** With the Jain or Vegan filter on, an "on request" dish is added as that preparation. */
function prepFor(d: Dish, f: Set<Filter>): Prep | null {
  if (f.has("jain") && d.jain === "on_request") return "jain";
  if (f.has("vegan") && d.vegan === "on_request") return "vegan";
  return null;
}

const DishRow = memo(function DishRow({ dish, inOrder, saved, onOpen, prep }: { dish: Dish; inOrder: number; saved: boolean; onOpen: (d: Dish, prep?: Prep | null) => void; prep: Prep | null }) {
  return (
    <li className="row">
      <button className="row-main" onClick={() => onOpen(dish, prep)} aria-label={`${dish.name}, ${money(dish.price)}. Yeh kya hai?`}>
        <div className="row-title">
          <DietMark dish={dish} />
          <span className="row-name">{dish.name}</span>
          <Heat dish={dish} />
        </div>
        <div className="row-sub">
          {dish.alcohol ? "Drinkers only · " : ""}
          {rowDetail(dish)}
        </div>
        {prep && <div className="line-prep">{prep === "jain" ? "Jain on request" : "Vegan on request"}</div>}
      </button>
      <div className="row-side">
        <span className="price">{money(dish.price)}</span>
        <button className={`icon-btn heart ${saved ? "on" : ""}`} aria-pressed={saved} aria-label={saved ? `Unsave ${dish.name}` : `Save ${dish.name} as an idea`} onClick={() => toggleShortlist(dish.id)}>
          <Heart on={saved} />
        </button>
        <button className={`add-btn ${inOrder ? "has" : ""}`} aria-label={`Add ${dish.name}${prep ? `, ${prep} preparation` : ""}${inOrder ? `, ${inOrder} in your order` : ""}`} onClick={() => (prep ? onOpen(dish, prep) : add(dish))}>
          {inOrder ? inOrder : "+"}
        </button>
      </div>
    </li>
  );
});

export function MenuList({ onOpen }: { onOpen: (d: Dish, prep?: Prep | null) => void }) {
  const table = useTable();
  const t = useStrings();
  const [query, setQuery] = useState("");
  const q = useDeferredValue(query);
  const [filters, setFilters] = useState<Set<Filter>>(new Set());
  const [open, setOpen] = useState<Set<string>>(new Set(["Starters"]));

  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const l of table.lines) m.set(l.dishId, (m.get(l.dishId) ?? 0) + l.qty);
    for (const b of table.bar) m.set(b.dishId, (m.get(b.dishId) ?? 0) + 1);
    return m;
  }, [table.lines, table.bar]);

  const toggleFilter = (f: Filter) => {
    const next = new Set(filters);
    if (next.has(f)) next.delete(f);
    else next.add(f);
    setFilters(next);
  };
  const toggleSection = (s: string) => {
    const next = new Set(open);
    if (next.has(s)) next.delete(s);
    else next.add(s);
    setOpen(next);
  };
  const jump = (s: string) => {
    setOpen((o) => new Set(o).add(s));
    requestAnimationFrame(() => document.getElementById(`sec-${s}`)?.scrollIntoView({ block: "start", behavior: "auto" }));
  };

  const results = useMemo(
    () => (q.trim() ? searchDishes(q).filter((d) => passes(d, filters, getTable().shortlist)) : null),
    [q, filters, table.shortlist], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const row = (d: Dish) => <DishRow key={d.id} dish={d} inOrder={counts.get(d.id) ?? 0} saved={table.shortlist.includes(d.id)} onOpen={onOpen} prep={prepFor(d, filters)} />;
  const filtering = filters.size > 0;

  return (
    <section className="menu" aria-label="Menu">
      <div className="search">
        <label htmlFor="menu-search" className="sr-only">Search the menu</label>
        <input id="menu-search" type="search" inputMode="search" autoComplete="off" placeholder={t.searchPlaceholder} value={query} onChange={(e) => setQuery(e.target.value)} />
        {query ? (
          <button className="clear" aria-label="Clear search" onClick={() => setQuery("")}>✕</button>
        ) : (
          <span className="clear" aria-hidden="true" style={{ display: "inline-flex", alignItems: "center", justifyContent: "center" }}><Search /></span>
        )}
      </div>
      <div className="filters" role="group" aria-label="Filters">
        {FILTERS.map((f) => (
          <button key={f} className="chip" aria-pressed={filters.has(f)} onClick={() => toggleFilter(f)}>
            {t.filters[f]}{f === "saved" && table.shortlist.length ? ` · ${table.shortlist.length}` : ""}
          </button>
        ))}
      </div>

      {results ? (
        <div aria-live="polite">
          <p className="muted small">{results.length ? `${results.length} ${results.length === 1 ? "match" : "matches"}` : `Nothing matches “${q}”. Try another word, or ask your server.`}</p>
          <ul className="rows">{results.map(row)}</ul>
        </div>
      ) : (
        <>
          <nav className="jump" aria-label="Jump to a section">
            {SECTIONS.map((s) => (
              <button key={s} className={open.has(s) ? "on" : ""} onClick={() => jump(s)}>{s}</button>
            ))}
          </nav>
          {SECTIONS.map((s) => {
            const all = BY_SECTION.get(s)!;
            const list = filtering ? all.filter((d) => passes(d, filters, table.shortlist)) : all;
            if (filtering && !list.length) return null;
            const isOpen = open.has(s) || (filtering && list.length <= 6);
            return (
              <section key={s} id={`sec-${s}`} className="section">
                <button className="section-head" aria-expanded={isOpen} aria-controls={`rows-${s}`} onClick={() => toggleSection(s)}>
                  <h2>{s}</h2>
                  <span className="count">{list.length} <span className="chev" aria-hidden="true">⌄</span></span>
                </button>
                {isOpen && <ul className="rows" id={`rows-${s}`}>{list.map(row)}</ul>}
              </section>
            );
          })}
          <div className="legend">
            <span><span className="diet-mark veg" aria-hidden="true"><span /></span> Veg</span>
            <span><span className="diet-mark nonveg" aria-hidden="true"><span /></span> Non-veg (egg counts here)</span>
            <span>Allergens: please ask the kitchen</span>
          </div>
        </>
      )}
    </section>
  );
}
