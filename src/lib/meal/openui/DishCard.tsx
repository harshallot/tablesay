"use client";

import { useEffect, useRef, useState } from "react";
import { Photo } from "@/components/Photo";
import { DISH_BY_ID, jainOk, SPICE_LABEL, type Dish } from "@/data/menu";
import { formatPaise, toPaise } from "../money";
import { matchScore } from "../policy";
import type { Task } from "../types";

const capital = (word: string) => word.slice(0, 1).toUpperCase() + word.slice(1);

/** Compare only the cards actually offered together. A tie has no winner. */
export function bestMatch(d: Dish, task?: Task) {
  const ids = task?.visible?.ids;
  if (!task || ids?.filter((id) => id === d.id).length !== 1 || !d.available) return false;
  const score = matchScore(d, task.prefs);
  return score > 0 && ids.every((id) => id === d.id || (DISH_BY_ID[id] && matchScore(DISH_BY_ID[id], task.prefs) < score));
}

/** Preferences pick which facts to highlight. Only catalogue terms reach the screen. */
export function cardReason(d: Dish, prefs: Task["prefs"] = {}) {
  const taste = typeof prefs.taste === "string" ? prefs.taste.trim().toLowerCase() : "";
  const texture = taste && matchScore(d, { taste }) ? d.textures.find((t) => t.includes(taste)) : undefined;
  const pair = [...new Set([texture, ...d.textures].filter((t): t is string => !!t))].slice(0, 2);
  const description = capital(pair.join(" and "));
  const diet = d.vegan === "yes" ? "vegan" : jainOk(d) ? "Jain" : "";
  if (matchScore(d, { ingredient: prefs.ingredient })) {
    return description ? `${d.name} is ${pair.join(" and ")}.` : d.desc;
  }
  if (!description) return d.desc;
  return diet ? `${description}, and it’s ${diet}.` : `${description}. ${d.desc.split(". ")[0].replace(/\.$/, "")}.`;
}

type Controls =
  | { onAdd: () => void; onMore?: () => void; onSimilar?: () => void; qty?: never; onQty?: never }
  | { qty: number; onQty: (n: number) => void; onAdd?: never; onMore?: never; onSimilar?: never };

type CardProps = {
  dish: Dish;
  variant: "compact" | "full";
  task?: Task;
  /** Host-written closeness line for a not-on-menu alternative; shown on the compact card. */
  why?: string;
} & Controls;

function Plate() {
  return (
    <svg className="dc-plate" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" aria-hidden="true">
      <circle cx="12" cy="13" r="8" /><circle cx="12" cy="13" r="4.5" /><path d="M3 4v5M5 4v5M4 9v11M20 4c-2 1-2 4-2 6h2v10" />
    </svg>
  );
}

function CardImage({ dish: d, badge, alternative }: { dish: Dish; badge: boolean; alternative: boolean }) {
  const egg = d.ingredient === "egg";
  const diet = !alternative && jainOk(d) ? "Jain" : d.veg === "yes" ? "Veg" : egg ? "Contains egg" : d.veg === "no" ? "Non-veg" : "Veg status not listed";
  return (
    <div className="dc-image">
      {d.hasPhoto ? <Photo key={d.id} dishId={d.id} name={d.name} fallback={<Plate />} /> : <Plate />}
      <span className="dc-diet" role="img" aria-label={diet} title={diet}><span /></span>
      {badge && <span className="dc-shine">Best match</span>}
    </div>
  );
}

const cheers = ["In your order", "Good choice", "Great choice", "Double up!", "Now we are talking"];

/** Shared by the registered offer and the host's added line. Quantity always comes from the meal. */
export function DishCardFace({ dish: d, variant, task, why, qty, onQty, onAdd, onMore, onSimilar }: CardProps) {
  const price = formatPaise(toPaise(d.price));
  const heat = SPICE_LABEL[d.spice];
  const compact = variant === "compact";
  const added = qty !== undefined;
  const previous = useRef(0);
  const [motion, setMotion] = useState<{ flip: "A" | "B"; delta: string } | null>(null);
  useEffect(() => {
    if (qty === undefined || previous.current === qty) return;
    const delta = qty - previous.current;
    previous.current = qty;
    setMotion((old) => ({ flip: old?.flip === "A" ? "B" : "A", delta: delta > 0 ? "+1" : "−1" }));
  }, [qty]);
  const art = <CardImage dish={d} badge={bestMatch(d, task)} alternative={!!why} />;
  const tags = [jainOk(d) && "Jain", d.vegan === "yes" && "Vegan", d.vegan === "on_request" && "Vegan on request", ...d.textures.slice(0, 2).map(capital)].filter(Boolean);
  const style = `dc-card dc-${variant}${motion ? ` dc-wiggle${motion.flip}` : ""}${d.available ? "" : " dc-sold"}`;
  const more = `Tell me more about ${d.name}`;
  const actions = !d.available ? (
    compact || !onSimilar ? <span className="dc-unavailable">Sold out</span> :
      <button type="button" className="dc-similar" onClick={onSimilar}>Find me something like it</button>
  ) : added ? (
    <div className="dc-step ms-pop">
      {!compact && <span>{cheers[Math.min(qty, cheers.length) - 1]}</span>}
      <div className="dc-count">
        <button type="button" aria-label={`Remove one ${d.name}`} onClick={() => onQty(qty - 1)}>−</button>
        <span aria-live="polite" aria-atomic="true"><span className="sr-only">{d.name}, quantity </span>{qty}</span>
        <button type="button" aria-label={`Add one ${d.name}`} onClick={() => onQty(qty + 1)}>+</button>
      </div>
      {motion && <span className={`dc-float dc-float${motion.flip}`} aria-hidden="true">{motion.delta}</span>}
    </div>
  ) : (
    <>
      {!compact && onMore && <button type="button" className="dc-more" aria-label={more} onClick={onMore}>Tell me more</button>}
      <button type="button" className="dc-add" aria-label={`Add ${d.name}, ${price}`} onClick={onAdd}>
        {compact ? <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg> : "Add to order"}
      </button>
    </>
  );

  if (compact) return (
    <article className={style} aria-label={d.name}>
      {art}
      {onMore && <button type="button" className="dc-thumb" aria-label={more} onClick={onMore} />}
      <div className="dc-body">
        <div>
          <strong>{d.name}</strong>
          <div className="dc-meta">{[heat, d.portion].filter(Boolean).join(" · ")}</div>
          {why && <div className="dc-reason dc-reason-compact"><strong>Why I would pick it</strong>{why}</div>}
          <span className="sr-only">{d.macros.protein >= 2 ? `About ${d.macros.protein} g protein. ` : ""}{!why && tags.join(", ")}</span>
        </div>
        <div className="dc-actions"><span className="dc-price">{price}</span>{actions}</div>
      </div>
    </article>
  );

  return (
    <article className={style} aria-label={d.name}>
      {art}
      {!d.available && <div className="dc-gone">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M6 6l12 12" /></svg>
        All gone for today
      </div>}
      <div className="dc-body">
        <div className="dc-title"><h3>{d.name}</h3><span className="dc-price">{price}</span></div>
        <div className="dc-meta">
          {heat && <span>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--ts-tomato)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3c1 4 5 6 5 11a5 5 0 0 1-10 0c0-3 2-4 2-7 1 1 2 3 3 4 0-3-1-5 0-8z" /></svg>
            {heat}
          </span>}
          {d.macros.protein >= 2 && <span>About {d.macros.protein} g protein</span>}
          {d.portion && <span>{d.portion}</span>}
        </div>
        <div className="dc-tags">{tags.map((tag) => <span key={String(tag)}>{tag}</span>)}</div>
        {d.available && <div className="dc-reason"><strong>Why I would pick it</strong>{cardReason(d, task?.prefs)}</div>}
      </div>
      <div className="dc-actions">{actions}</div>
    </article>
  );
}
