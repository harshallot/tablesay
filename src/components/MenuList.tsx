"use client";
// The text menu: search, filters, a compact jump bar and sections. Only open sections mount rows.
import { memo, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { feedback, useCountCue } from "@/lib/motion/feedback";
import { MENU, SECTIONS, jainOk, searchDishes, veganOk, type Dish } from "@/data/menu";
import { addOne, getTable, stepLine, toggleShortlist, undo, useTable, type Prep } from "@/lib/table";
import { openHold } from "@/lib/hold";
import { addProblemText } from "@/lib/addProblem";
import { showToast } from "@/lib/toast";
import { countableDesserts } from "@/lib/sweets";
import { HEAT_LABEL, spiceOk, type MenuHeat } from "@/lib/spice";
import dynamic from "next/dynamic";
const SpiceSheet = dynamic(() => import("./SpiceSheet"), { ssr: false });
import { useStrings } from "@/lib/useLang";
import { DietMark, Heat, money } from "./marks";
import { Heart, Minus, Plus, Search } from "./icons";
import { photoFor } from "./Photo";

type Filter = "veg" | "jain" | "vegan" | "saved";
const FILTERS: Filter[] = ["veg", "jain", "vegan", "saved"];

const BY_SECTION = new Map<string, Dish[]>(SECTIONS.map((s) => [s, MENU.filter((d) => d.category === s)]));

function passes(d: Dish, f: Set<Filter>, saved: string[], heat: MenuHeat | null = null) {
  if (!spiceOk(d, heat)) return false;
  if (f.has("veg") && d.veg !== "yes") return false;
  if (f.has("jain") && !jainOk(d)) return false;
  if (f.has("vegan") && !veganOk(d)) return false;
  if (f.has("saved") && !saved.includes(d.id)) return false;
  return true;
}

/** A row's +: one plate, through the same checked add as every other path. A table rule opens the hold sheet. */
export function add(d: Dish, prep: Prep | null = null) {
  const r = addOne(d.id, 1, null, prep);
  if (!r.ok) {
    if (r.problem === "diet" && r.rule) return openHold({ dishId: d.id, qty: 1, rule: r.rule });
    return showToast(addProblemText(r));
  }
  const how = prep === "vegan" ? " · vegan preparation" : "";
  showToast(d.alcohol ? `${d.name} added to the bar tally` : `${d.name} added${how}`, () => undo());
}

/** With the Vegan filter on, an "on request" dish is added as that preparation. Jain dishes are their own items. */
function prepFor(d: Dish, f: Set<Filter>): Prep | null {
  if (f.has("vegan") && d.vegan === "on_request") return "vegan";
  return null;
}

/** The same Wikimedia file the dish sheet shows (other thumbnail sizes aren't served); loaded lazily. */
function thumb(id: string): string | null {
  return photoFor(id)?.url ?? null;
}

function CardPhoto({ dish }: { dish: Dish }) {
  const src = thumb(dish.id);
  const [broken, setBroken] = useState(false);
  return (
    <span className="card-photo" aria-hidden="true">
      {src && !broken ? (
        <img src={src} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" draggable={false} onError={() => setBroken(true)} />
      ) : (
        <span className="card-photo-blank">{dish.name.slice(0, 1)}</span>
      )}
    </span>
  );
}

/** One dish in the two-column grid: photo, name, price, and a round add that becomes a stepper. */
const DishCard = memo(function DishCard({ dish, inOrder, saved, onOpen, prep, plainKey, plainQty }: {
  dish: Dish; inOrder: number; saved: boolean; onOpen: (d: Dish, prep?: Prep | null) => void; prep: Prep | null; plainKey: string | null; plainQty: number;
}) {
  const plus = () => (prep ? onOpen(dish, prep) : add(dish));
  // The value and its accessible label change first; the numeral and the Add/stepper swap only ease in.
  const numRef = useCountCue<HTMLSpanElement>(inOrder);
  const cardRef = useRef<HTMLLIElement>(null);
  const has = inOrder > 0;
  const had = useRef(has);
  useLayoutEffect(() => {
    if (had.current !== has) feedback().swap(cardRef.current?.querySelector(has ? ".card-stepper" : ".card-add"));
    had.current = has;
  }, [has]);
  return (
    <li ref={cardRef} className={`dish-card${dish.available ? "" : " off"}`}>
      <button className="card-main" onClick={() => onOpen(dish, prep)} aria-label={`${dish.name}, ${money(dish.price)}${dish.available ? "" : ", not available today"}. What is this?`}>
        <CardPhoto dish={dish} />
        <span className="card-title">
          <DietMark dish={dish} />
          <span className="card-name">{dish.name}</span>
        </span>
        <span className="card-meta">
          <span className="price">{money(dish.price)}</span>
          <Heat dish={dish} />
          {prep && <span className="line-prep">{prep === "jain" ? "Jain" : "Vegan"}</span>}
        </span>
      </button>
      <button className={`icon-btn heart card-heart ${saved ? "on" : ""}`} aria-pressed={saved} aria-label={saved ? `Unsave ${dish.name}` : `Save ${dish.name} as an idea`} onClick={() => toggleShortlist(dish.id)}>
        <Heart on={saved} />
      </button>
      {dish.available && (inOrder > 0 ? (
        <span className="card-stepper" role="group" aria-label={`${dish.name}: ${inOrder} in your order`}>
          <button type="button" aria-label={plainKey ? `One less ${dish.name}` : `Change ${dish.name} in your order`} onClick={() => (plainKey ? stepLine(plainKey, -1) : onOpen(dish, prep))}><Minus /></button>
          <span className="num" ref={numRef} aria-live="polite">{inOrder}</span>
          <button type="button" aria-label={`One more ${dish.name}`} onClick={plus}><Plus /></button>
        </span>
      ) : (
        <button type="button" className="card-add" aria-label={`Add ${dish.name}${prep ? `, ${prep} preparation` : ""}`} onClick={plus}><Plus /></button>
      ))}
    </li>
  );
});

export function MenuList({ onOpen, onSweets }: { onOpen: (d: Dish, prep?: Prep | null) => void; onSweets?: () => void }) {
  const table = useTable();
  const t = useStrings();
  const [query, setQuery] = useState("");
  const q = useDeferredValue(query);
  const [filters, setFilters] = useState<Set<Filter>>(new Set());
  const [open, setOpen] = useState<Set<string>>(new Set(["Starters"]));
  const [heat, setHeat] = useState<MenuHeat | null>(null);
  const [spiceOpen, setSpiceOpen] = useState(false);

  // The plain line for a dish (no name, no preparation) is the one the grid's minus can lower.
  const plain = useMemo(() => {
    const m = new Map<string, { key: string; qty: number }>();
    for (const l of table.lines) if (!l.who && !l.prep && !m.has(l.dishId)) m.set(l.dishId, { key: l.key, qty: l.qty });
    return m;
  }, [table.lines]);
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

  // "Ready for mains?" and other home invitations ask for a section by name.
  useEffect(() => {
    const go = (e: Event) => {
      const s = (e as CustomEvent<string>).detail;
      if (!SECTIONS.includes(s as (typeof SECTIONS)[number])) return;
      setOpen((o) => new Set(o).add(s));
      requestAnimationFrame(() => {
        const el = document.getElementById(`sec-${s}`);
        el?.scrollIntoView({ block: "start", behavior: "auto" });
        el?.querySelector<HTMLButtonElement>(".section-head")?.focus({ preventScroll: true });
      });
    };
    window.addEventListener("menu:jump", go);
    return () => window.removeEventListener("menu:jump", go);
  }, []);
  const sweets = useMemo(() => countableDesserts(table.party).length > 0, [table.party]);

  const results = useMemo(
    () => (q.trim() ? searchDishes(q).filter((d) => passes(d, filters, getTable().shortlist, heat)) : null),
    [q, filters, table.shortlist, heat], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const row = (d: Dish) => (
    <DishCard key={d.id} dish={d} inOrder={counts.get(d.id) ?? 0} saved={table.shortlist.includes(d.id)} onOpen={onOpen} prep={prepFor(d, filters)} plainKey={plain.get(d.id)?.key ?? null} plainQty={plain.get(d.id)?.qty ?? 0} />
  );
  const filtering = filters.size > 0 || heat !== null;

  return (
    <section className="menu" id="menu" tabIndex={-1} aria-label="Menu">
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
        <button className="chip" aria-pressed={heat !== null} aria-haspopup="dialog" onClick={() => setSpiceOpen(true)}>
          {heat === null ? "Spice" : `Spice: ${HEAT_LABEL[heat]}${heat === "none" ? "" : " or less"}`}
        </button>
      </div>
      {spiceOpen && <SpiceSheet value={heat} onApply={(v) => { setHeat(v); setSpiceOpen(false); }} onClose={() => setSpiceOpen(false)} />}

      {results ? (
        <div aria-live="polite">
          <p className="muted small">{results.length ? `${results.length} ${results.length === 1 ? "match" : "matches"}` : `Nothing matches “${q}”. Try another word, or ask your server.`}</p>
          <ul className="dish-grid">{results.map(row)}</ul>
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
            const list = filtering ? all.filter((d) => passes(d, filters, table.shortlist, heat)) : all;
            if (filtering && !list.length) return null;
            const isOpen = open.has(s) || (filtering && list.length <= 6);
            return (
              <section key={s} id={`sec-${s}`} className="section">
                <button className="section-head" aria-expanded={isOpen} aria-controls={`rows-${s}`} onClick={() => toggleSection(s)}>
                  <h2>{s}</h2>
                  <span className="count">{list.length} <span className="chev" aria-hidden="true">⌄</span></span>
                </button>
                {isOpen && s === "Desserts" && sweets && onSweets && (
                  <div className="note-actions"><button type="button" className="chip" onClick={onSweets}>One piece each</button></div>
                )}
                {isOpen && <ul className="dish-grid" id={`rows-${s}`}>{list.map(row)}</ul>}
              </section>
            );
          })}
          <div className="legend">
            <span><span className="diet-mark veg" aria-hidden="true"><span /></span> Veg</span>
            <span><span className="diet-mark nonveg" aria-hidden="true"><span /></span> Non-veg (egg counts here)</span>
            <span>Allergens: please ask the kitchen</span>
            <span>Reference photos from Wikimedia Commons, credited on each dish.</span>
          </div>
        </>
      )}
    </section>
  );
}
