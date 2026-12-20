"use client";
// DishCompare and DishExplainer faces, restyled to the canvas (docs/v4/codex/canvas/DishCompare.dc.html,
// DishExplainer.dc.html). Props and @Do wiring stay in registry.tsx; these faces read the catalogue
// and stored flavour estimates. Canvas sample ingredients, tastes and steps are never copied.
// spice comes from the catalogue and estimated flavour bars come from the stored estimates.
import profiles from "../../../../data/taste-profiles.json";
import { Photo } from "@/components/Photo";
import { jainOk, SPICE_LABEL, type Dish } from "@/data/menu";
import { formatPaise, toPaise } from "../money";
import { matchScore } from "../policy";
import type { Line, Task } from "../types";
import { cardReason } from "./DishCard";

const capital = (word: string) => word.slice(0, 1).toUpperCase() + word.slice(1);
const price = (d: Dish) => formatPaise(toPaise(d.price));

/** The badge goes only to a strictly higher, positive match score. A tie, or neither matching, gets none. */
export function bestCompareIndex(dishes: Dish[], task?: Task): number {
  const scores = dishes.map((d) => matchScore(d, task?.prefs ?? {}));
  const best = Math.max(...scores);
  if (best <= 0 || scores.filter((s) => s === best).length !== 1) return -1;
  const i = scores.indexOf(best);
  return dishes[i].available ? i : -1;
}

/** Chosen is read from the meal, never from props: the task is fulfilled and exactly one of the pair is in the round. */
export function chosenCompareIndex(dishes: Dish[], task: Task | undefined, lines: Line[]): number {
  if (task?.status !== "fulfilled") return -1;
  const inRound = dishes.map((d) => lines.some((l) => l.dishId === d.id && l.status !== "held"));
  return inRound.filter(Boolean).length === 1 ? inRound.indexOf(true) : -1;
}

/** A compare tap keeps the program's validated @Do for that dish, exactly as before the restyle. */
export function compareChoose(d: Dish, choose: unknown, trigger: (label: string, x: undefined, action: never) => void) {
  return () => trigger(`Add ${d.name}`, undefined, choose as never);
}

function dietLabel(d: Dish): string {
  if (jainOk(d)) return "Jain";
  if (d.veg === "yes") return "Veg";
  if (d.ingredient === "egg") return "Contains egg";
  if (d.veg === "no") return "Non-veg";
  return "Veg status not listed";
}

function DietBadge({ d, className }: { d: Dish; className: string }) {
  const label = dietLabel(d);
  return (
    <span className={`${className} diet-${label.toLowerCase().replace(/[^a-z]+/g, "-")}`} role="img" aria-label={label} title={label}>
      <span />
    </span>
  );
}

function Plate({ className = "cp-plate" }: { className?: string }) {
  return (
    <svg className={className} width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" aria-hidden="true">
      <circle cx="12" cy="13" r="8" /><circle cx="12" cy="13" r="4.5" /><path d="M3 4v5M5 4v5M4 9v11M20 4c-2 1-2 4-2 6h2v10" />
    </svg>
  );
}

const SPICE_RANK: Record<Dish["spice"], number> = { none: 0, mild: 1, medium: 2, hot: 3, "n/a": -1 };

type Row = { label: string; values: [string, string]; better: number };

function compareRows(a: Dish, b: Dish, task?: Task, prefs?: { taste?: string; ingredient?: string }): Row[] {
  const stated = prefs?.taste ?? task?.prefs.taste;
  const taste = typeof stated === "string" ? stated.trim().toLowerCase() : "";
  const rows: Row[] = [];
  if (a.spice !== "n/a" || b.spice !== "n/a") {
    // A tick only when the guest asked for mild and one dish is plainly milder.
    const wantsMild = /mild|not spicy|less spicy/.test(taste);
    const better = wantsMild && SPICE_RANK[a.spice] !== SPICE_RANK[b.spice] ? (SPICE_RANK[a.spice] < SPICE_RANK[b.spice] ? 0 : 1) : -1;
    rows.push({ label: "Spice", values: [SPICE_LABEL[a.spice] || "Not listed", SPICE_LABEL[b.spice] || "Not listed"], better });
  }
  if (a.textures.length || b.textures.length) {
    const feels = (d: Dish) => d.textures.slice(0, 3).map(capital).join(", ") || "Not listed";
    const hit = (d: Dish) => (taste ? d.textures.some((t) => t.toLowerCase().includes(taste)) : false);
    rows.push({ label: "Feels like", values: [feels(a), feels(b)], better: hit(a) !== hit(b) ? (hit(a) ? 0 : 1) : -1 });
  }
  if (a.macros.protein >= 2 || b.macros.protein >= 2) {
    const grams = (d: Dish) => (d.macros.protein >= 2 ? `About ${d.macros.protein} g` : "—");
    rows.push({ label: "Protein", values: [grams(a), grams(b)], better: -1 });
  }
  const jain = (d: Dish) => (jainOk(d) ? "Yes" : "Not on the Jain menu");
  rows.push({ label: "Jain option", values: [jain(a), jain(b)], better: jainOk(a) !== jainOk(b) ? (jainOk(a) ? 0 : 1) : -1 });
  return rows;
}

export function DishCompareFace({ dishes, task, chosen, onChoose, bestIndex, prefs }: {
  dishes: [Dish, Dish];
  task?: Task;
  chosen: number;
  onChoose: [() => void, () => void];
  /** Host-computed Best match for a task-less compare, scored only against prefs stated that turn. */
  bestIndex?: number;
  prefs?: { taste?: string; ingredient?: string };
}) {
  const best = chosen === -1 ? bestIndex ?? bestCompareIndex(dishes, task) : -1;
  const rows = compareRows(dishes[0], dishes[1], task, prefs);
  const verdict = chosen !== -1
    ? `${dishes[chosen].name} is in your round.`
    : best !== -1
      ? `Best match for you: ${cardReason(dishes[best], prefs ?? task?.prefs)}`
      : null;
  return (
    <section className="cp-compare" aria-label={`Compare ${dishes[0].name} and ${dishes[1].name}`}>
      <h2 className="cp-heading">{chosen !== -1 ? "Settled!" : `${dishes[0].name} or ${dishes[1].name}?`}</h2>
      <div className="cp-cols">
        {dishes.map((d, i) => {
          const isChosen = i === chosen;
          const steppedBack = chosen !== -1 && !isChosen;
          return (
            <article key={d.id} className={`cp-col${steppedBack ? " cp-back" : ""}`} aria-label={d.name}>
              <div className={`cp-image${isChosen ? " cp-image-chosen" : i === best ? " cp-image-best" : ""}`}>
                {d.hasPhoto ? <Photo key={d.id} dishId={d.id} name={d.name} fallback={<Plate />} /> : <Plate />}
                <DietBadge d={d} className="cp-diet" />
                {i === best && <span className="cp-badge cp-nudge">Best match</span>}
                {isChosen && <span className="cp-stamp">Chosen</span>}
              </div>
              <strong className="cp-name">{d.name}</strong>
              <div className="cp-price">{price(d)}</div>
              {d.portion && <div className="cp-portion">{d.portion}</div>}
            </article>
          );
        })}
      </div>
      <div className="cp-rows">
        <CompareTastes dishes={dishes} />
        {rows.map((r) => (
          <div key={r.label} className="cp-row">
            <span className="cp-row-label">{r.label}</span>
            {r.values.map((v, i) => (
              <span key={i} className={r.better === i ? "cp-better" : undefined}>
                {v}
                {r.better === i && (
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" role="img" aria-label="Better for you"><path d="M5 12l5 5 9-10" /></svg>
                )}
              </span>
            ))}
          </div>
        ))}
      </div>
      {verdict && <p className="cp-verdict">{verdict}</p>}
      <div className="cp-actions">
        {dishes.map((d, i) => {
          const isChosen = i === chosen;
          const label = isChosen ? "Added" : chosen !== -1 ? `Swap to ${d.name.split(" ")[0]}` : `Go with ${d.name.split(" ")[0]}`;
          return (
            <button
              key={d.id}
              type="button"
              className={`cp-choose${isChosen || i === best ? " cp-choose-primary" : ""}`}
              aria-label={isChosen ? `${d.name} added` : `Add ${d.name}, ${price(d)}`}
              aria-pressed={isChosen}
              onClick={onChoose[i]}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d={isChosen ? "M5 12l5 5L20 7" : "M12 5v14M5 12h14"} />
              </svg>
              {label}
            </button>
          );
        })}
      </div>
    </section>
  );
}

const flavours = [
  ["tangy", "#7fa83a", "#eef5e0"], ["sweet", "#d9762a", "#fcebd9"],
  ["smoky", "#855035", "#f3e4d0"], ["rich", "#b8862a", "#f6ecd5"], ["fresh", "#348257", "#e6f6ec"],
] as const;
const intensities = ["None", "Subtle", "Noticeable", "Pronounced"];
const profileOf = (d: Dish) => profiles[d.id as keyof typeof profiles];

export function tasteBars(d: Dish) {
  const profile = profileOf(d);
  if (!profile) return [];
  return flavours.map(([key, color, tint]) => {
    const level = profile[key];
    return { label: capital(key), color, tint, level, pct: level / 3 * 100, word: intensities[level] };
  });
}

function TasteBar({ pct, color }: { pct: number; color: string }) {
  return (
    <span aria-hidden="true" className="de-bar-track">
      <span className="de-grow" style={{ width: `${pct}%`, background: color }} />
    </span>
  );
}

function CompareTastes({ dishes }: { dishes: [Dish, Dish] }) {
  const [a, b] = dishes.map(tasteBars);
  if (!a.length || !b.length) return null;
  return (
    <div className="cp-tastes" role="group" aria-label="Estimated taste">
      <div className="cp-row cp-words">
        <span className="cp-row-label">Estimated taste</span>
        {dishes.map((d) => <span key={d.id}>{profileOf(d).words.join(", ")}</span>)}
      </div>
      {a.map((bar, i) => (
        <div key={bar.label} className="cp-row cp-taste">
          <span className="cp-row-label">{bar.label}</span>
          {[bar, b[i]].map((v, j) => (
            <span key={dishes[j].id}>
              <span className="sr-only">{dishes[j].name}, {v.word}</span>
              <TasteBar {...v} />{v.level}/3
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}

const CHIP_COLORS = ["#e8b65a", "#f3d58c", "#fbf3ea", "#7a3a22", "#4e9a3b", "#f2b233"];

export function DishExplainerFace({ dish: d, inRound }: { dish: Dish; inRound?: boolean }) {
  const bars = tasteBars(d);
  const serves = d.servesMin === d.servesMax ? `Serves ${d.servesMin}` : `Serves ${d.servesMin} to ${d.servesMax}`;
  const diet = [jainOk(d) ? "On the Jain menu" : null, d.vegan === "yes" ? "Vegan" : d.vegan === "on_request" ? "Vegan on request" : null].filter(Boolean).join(" · ");
  const facts = [
    d.macros.protein >= 2 ? `About ${d.macros.protein} g protein per order. ${serves}.` : `${serves}.`,
    diet || (SPICE_LABEL[d.spice] ? `Heat: ${SPICE_LABEL[d.spice].toLowerCase()}.` : null),
    "Allergens: please ask your server.",
  ].filter((x): x is string => !!x);
  const pieces = d.pieces && d.pieces <= 8 ? d.pieces : 0;
  const cols = pieces <= 4 ? pieces : pieces <= 6 ? 3 : 4;
  return (
    <section className="de-explain" aria-label={`About ${d.name}`}>
      <div className="de-photo">
        {d.hasPhoto ? <Photo key={d.id} dishId={d.id} name={d.name} eager fallback={<Plate className="de-plate" />} /> : <Plate className="de-plate" />}
        <DietBadge d={d} className="de-diet" />
      </div>
      <div className="de-head">
        <div>
          <div className="de-eyebrow">New to this?</div>
          <h2 className="de-name">{d.name}</h2>
        </div>
        <span className="de-price">{price(d)}</span>
      </div>

      <section aria-label="What is in it">
        <div className="de-section-title">What is in it</div>
        <div className="de-chips">
          <span className="de-chip" style={{ animationDelay: "0.25s" }}>
            <span aria-hidden="true" className="de-chip-dot" style={{ background: CHIP_COLORS[0] }} />
            {capital(d.ingredient)}
          </span>
        </div>
        {d.desc && <p className="de-desc">{d.desc}</p>}
      </section>

      {(bars.length > 0 || d.spice !== "n/a") && (
        <section aria-label="How it tastes" className="de-tastes">
          {d.spice !== "n/a" && (
            <div className="de-taste-row">
              <span className="de-taste-label">Spice</span>
              <TasteBar pct={{ none: 0, mild: 40, medium: 60, hot: 80 }[d.spice]} color="#c0391f" />
              <span className="de-taste-word" style={{ background: "#f9e1db" }}>{d.spice === "hot" ? "Hot" : SPICE_LABEL[d.spice]}</span>
            </div>
          )}
          {bars.length > 0 && (
            <div className="de-profile"><strong>Estimated taste</strong> {profileOf(d).words.join(", ")}</div>
          )}
          {bars.map((t) => (
            <div key={t.label} className="de-taste-row">
              <span className="de-taste-label">{t.label}</span>
              <TasteBar {...t} />
              <span className="de-taste-word" style={{ background: t.tint }}>{t.word}</span>
            </div>
          ))}
        </section>
      )}

      {d.portion && (
        <section aria-label="How big" className="de-portion">
          {pieces > 0 && (
            <svg width="116" height="72" viewBox="0 0 116 72" aria-hidden="true" className="de-hand">
              <g transform="translate(12 0)">
                <g fill="#d9a35e" stroke="#d9a35e" strokeWidth="3" strokeLinejoin="round">
                  <rect x="10.5" y="16" width="7" height="28" rx="3.5" /><rect x="18" y="10" width="7" height="34" rx="3.5" /><rect x="25.5" y="12" width="7" height="32" rx="3.5" /><rect x="33" y="19" width="6.5" height="25" rx="3.25" />
                  <rect x="7" y="36" width="7.5" height="20" rx="3.75" transform="rotate(-35 10.75 54)" /><rect x="10" y="36" width="30" height="28" rx="10" />
                </g>
                <g fill="#f6e3c9">
                  <rect x="10.5" y="16" width="7" height="28" rx="3.5" /><rect x="18" y="10" width="7" height="34" rx="3.5" /><rect x="25.5" y="12" width="7" height="32" rx="3.5" /><rect x="33" y="19" width="6.5" height="25" rx="3.25" />
                  <rect x="7" y="36" width="7.5" height="20" rx="3.75" transform="rotate(-35 10.75 54)" /><rect x="10" y="36" width="30" height="28" rx="10" />
                </g>
                <circle cx="25.5" cy="51" r="9" fill="#e8b65a" stroke="#a8692b" strokeWidth="1.4" />
                <path d="M20.5 48a5.5 5.5 0 0 1 4.5-3" stroke="#f6d99a" strokeWidth="1.6" strokeLinecap="round" fill="none" />
              </g>
              {Array.from({ length: pieces }, (_, i) => {
                const r = Math.floor(i / cols);
                const c = i % cols;
                return <circle key={i} cx={84 + (c - (cols - 1) / 2) * 15} cy={pieces <= 4 ? 36 : r ? 44 : 28} r="7" fill="#e8b65a" stroke="#a8692b" strokeWidth="1.2" />;
              })}
            </svg>
          )}
          <div>
            <div className="de-portion-line">{d.pieces ? `${d.pieces} pieces a plate` : d.portion}</div>
            <div className="de-portion-sub">{d.pieces ? `${d.portion} · ${serves.toLowerCase()}` : serves}</div>
          </div>
        </section>
      )}

      <section aria-label="The short version" className="de-facts">
        <div className="de-facts-head">
          <svg className="de-chomp" width="26" height="26" viewBox="0 0 26 26" aria-hidden="true"><path d="M13 2a11 11 0 1 0 11 11 4 4 0 0 1-4-4 4 4 0 0 1-3-3 4 4 0 0 1-4-4z" fill="#e8b65a" stroke="#a8692b" strokeWidth="1.4" /><circle cx="9" cy="14" r="1.2" fill="#a8692b" /><circle cx="14" cy="18" r="1.2" fill="#a8692b" /></svg>
          <strong>The short version</strong>
        </div>
        <ol className="de-steps">
          {facts.map((text, i) => (
            <li key={i} className="de-step" style={{ animationDelay: `${0.55 + i * 0.12}s` }}>
              <span aria-hidden="true" className="de-step-n">{i + 1}</span>
              {text}
            </li>
          ))}
        </ol>
      </section>

      {inRound && <span role="status" className="de-added ms-pop">In your round</span>}
    </section>
  );
}
