// StatusNotice and DietMix faces, matched to docs/v4/codex/canvas/StatusNotice.dc.html and
// DietMix.dc.html. The canvas StatusNotice kinds sent/waiter/unavailable/info and its action
// buttons have no host input here (a hold id is the only prop), so they are not faked. DietMix
// carries both the task section and the "Who eats what" elicitation editor (host-issued action
// ids in optionIds). Everything shown is host data from the meal; no model prose.
import type { ReactNode } from "react";
import type { Hold, Rule } from "../types";

const capital = (s: string) => s.replace(/^./, (c) => c.toUpperCase());

function ShieldIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6z" />
      <path d="M12 8v5M12 16.5v.5" />
    </svg>
  );
}

function InfoIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v6M12 7.5v.5" />
    </svg>
  );
}

/**
 * A hold notice. Allergy holds use the canvas allergy look (shield, pulse); conflict holds use
 * the canvas info look, the closest kind the props can carry. Copy keeps the previous meaning:
 * allergy dishes wait for the server check and are not counted or sent; conflict dishes are on
 * hold, not removed. No buttons: the props carry no action, and allergy holds are released
 * only from the server view.
 */
export function StatusNoticeFace({ hold, who, allergen, heldDishes }: {
  hold: Hold;
  who: string;
  allergen?: string;
  heldDishes?: string[];
}) {
  if (hold.releasedAt) return null;
  const allergy = hold.reason === "allergy";
  const title = allergy
    ? allergen ? `${capital(allergen)} check before we cook` : "Allergy check before we cook"
    : "Some dishes are on hold";
  const body = allergy
    ? `Dishes for ${who} are on hold until your server checks the allergy with you. Nothing on hold is counted or sent.`
    : `Some dishes for ${who} no longer fit what you told me. They're on hold, not removed.`;
  return (
    <section className={`sn-notice sn-in ${allergy ? "sn-allergy" : "sn-conflict"}`} role="status" aria-label={title}>
      <div className="sn-row">
        <span aria-hidden="true" className={`sn-icon ${allergy ? "sn-pulse" : "sn-pop"}`}>
          {allergy ? <ShieldIcon /> : <InfoIcon />}
        </span>
        <div className="sn-text">
          <h3 className="sn-title">{title}</h3>
          <p className="sn-body">{body}</p>
          {heldDishes && heldDishes.length > 0 && <p className="sn-held">On hold: {heldDishes.join(", ")}</p>}
        </div>
      </div>
    </section>
  );
}

export type DietMark = "jain" | "vegan" | "veg" | "nonveg" | "egg";

const MARK_LABEL: Record<DietMark, string> = {
  jain: "Jain", vegan: "Vegan", veg: "Veg", nonveg: "Non-veg", egg: "Egg only",
};

/** Canvas diet marks: leaf for Jain/vegan, dot for veg/egg, triangle for non-veg. */
export function DietMarkIcon({ mark }: { mark: DietMark }) {
  return (
    <span className={`dm-mark dm-mark-${mark}`} role="img" aria-label={MARK_LABEL[mark]}>
      {(mark === "jain" || mark === "vegan") && (
        <svg className="dm-leaf" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true">
          <path d="M5 20c0-9 5-15 15-16-1 10-7 15-15 16zM5 20l8-8" />
        </svg>
      )}
      {(mark === "veg" || mark === "egg") && <span className="dm-dot" aria-hidden="true" />}
      {mark === "nonveg" && (
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M5 1l4 8H1z" fill="currentColor" /></svg>
      )}
    </span>
  );
}

const RULE_MARK: Partial<Record<Rule, DietMark>> = { jain: "jain", vegan: "vegan", veg: "veg", nonveg_ok: "nonveg" };
const RULE_LINE: Partial<Record<Rule, string>> = {
  jain: "Jain · no onion, garlic or root veg",
  vegan: "Vegan · no dairy, ghee or honey",
  veg: "Veg · no meat, fish or egg",
  nonveg_ok: "Non-veg · chicken, mutton, fish, egg",
};

/** Diet marks and the diet line for a task's audiences, from their stored rules only. */
export function dietMarksFor(rules: Rule[]): DietMark[] {
  const marks: DietMark[] = [];
  // A stricter rule already says what a looser one would: Jain/vegan guests are veg too.
  const shown = rules.filter((r) => !(r === "veg" && (rules.includes("jain") || rules.includes("vegan"))));
  for (const rule of ["jain", "vegan", "veg", "nonveg_ok"] as Rule[]) {
    if (!shown.includes(rule)) continue;
    const mark = RULE_MARK[rule];
    if (mark && rules.includes(rule) && !marks.includes(mark)) marks.push(mark);
  }
  return marks;
}

export function dietLineFor(rules: Rule[]): string {
  // A stricter rule already says what a looser one would: Jain/vegan guests are veg too.
  const shown = rules.filter((r) => RULE_LINE[r] && !(r === "veg" && (rules.includes("jain") || rules.includes("vegan"))));
  return shown.map((r) => RULE_LINE[r]).join("  ·  ");
}

/**
 * One task's section in the canvas DietMix visual language: Varela heading with diet marks, a
 * diet line, an allergy line in red when the table has one, the task's cards and its option
 * chips. With no heading it is the task-less closest-alternatives section.
 */
export function DietMixFace({ heading, ariaLabel, marks, dietLine, allergyLine, cards, options }: {
  heading?: string;
  ariaLabel: string;
  marks?: DietMark[];
  dietLine?: string;
  allergyLine?: string;
  cards: ReactNode;
  options?: ReactNode;
}) {
  return (
    <section className="dm-mix ms-rise" aria-label={ariaLabel}>
      {heading && (
        <div className="dm-head">
          <h3 className="dm-heading">
            {marks && marks.length > 0 && (
              <span className="dm-marks">{marks.map((m) => <DietMarkIcon key={m} mark={m} />)}</span>
            )}
            {heading}
          </h3>
          {dietLine && <p className="dm-diet dm-sub">{dietLine}</p>}
          {allergyLine && <p className="dm-allergy">{allergyLine}</p>}
        </div>
      )}
      {cards}
      {options}
    </section>
  );
}

// ---------- DietMix elicitation: "Who eats what" ----------
// Matched to DietMix.dc.html / DietMixStates.dc.html. Counts, status and allergy state are host
// data from the meal; every button fires a host-issued action id through the dispatcher.
import { ALLERGY_OPTIONS, AVOID_OPTIONS, avoids, allergySummary, dietStatus, dietSummary, type DietCounts, type DietRowKey } from "../dietmix";
import type { Constraint } from "../types";

const ROW_DEF: Record<DietRowKey, { label: string; sub: string; mark: DietMark; parent?: string }> = {
  veg: { label: "Veg", sub: "No meat, fish or egg", mark: "veg" },
  jain: { label: "Jain", sub: "No onion, garlic or root veg", mark: "jain", parent: "veg" },
  vegan: { label: "Vegan", sub: "No dairy, ghee or honey", mark: "vegan", parent: "veg" },
  nonveg: { label: "Non-veg", sub: "Chicken, mutton, fish, egg", mark: "nonveg" },
};

export function DietEditorFace({ counts, total, rows, constraints, lockedAllergies, note, confirmed, actionIds, onAction }: {
  counts: DietCounts;
  total: number | null;
  rows: ("jain" | "vegan")[];
  constraints: Constraint[];
  /** Allergens under a real hold (a covered line exists): locked until the server view releases it. */
  lockedAllergies?: string[];
  note?: string;
  confirmed?: boolean;
  /** Host-issued ids by suffix: veg_dec, veg_inc, jain_dec, ..., allergy_peanut, done, change. */
  actionIds: Record<string, string>;
  onAction: (id: string) => void;
}) {
  const allergy = allergySummary(constraints);
  if (confirmed) {
    return (
      <section className="dm-confirmed ms-rise" aria-label="Who eats what">
        <span aria-hidden="true" className="dm-check ms-pop">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path className="ms-draw" d="M5 12l5 5 9-10" /></svg>
        </span>
        <span className="dm-confirmed-text">
          <span className="dm-confirmed-kicker">Who eats what</span>
          <strong>{dietSummary(counts)}</strong>
          {allergy && <span className="dm-allergy">{allergy}</span>}
        </span>
        <button type="button" className="dm-change" onClick={() => actionIds.change && onAction(actionIds.change)}>Change</button>
      </section>
    );
  }
  const status = dietStatus(counts, total, note);
  const keys: DietRowKey[] = ["veg", ...rows, "nonveg"];
  const subsetSum = counts.jain + counts.vegan;
  const on = new Set(constraints.filter((c) => c.type === "allergy" && c.subject === "meal").map((c) => String(c.value)));
  return (
    <section className="dm-editor" aria-label="Who eats what">
      <div>
        <h3 className="dm-question">Who eats what?</h3>
        <div role="status" className={`dm-status${status.tooMany ? " dm-status-over" : status.ok ? " dm-status-ok" : ""}`}>
          {status.ok && (
            <span aria-hidden="true" className="dm-check dm-check-sm dm-cheer">
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round"><path className="ms-draw" d="M5 12l5 5 9-10" /></svg>
            </span>
          )}
          {status.text}
        </div>
      </div>
      {actionIds.skip && <button type="button" className="dm-skip" onClick={() => onAction(actionIds.skip)}>
        Skip, just show me ideas
      </button>}
      <div className="dm-rows">
        {keys.map((key) => {
          const def = ROW_DEF[key];
          const isSub = !!def.parent;
          const atCap = isSub && subsetSum >= counts.veg;
          return (
            <div key={key} className={`dm-row${isSub ? " dm-row-sub dm-sub" : ""}`}>
              <DietMarkIcon mark={def.mark} />
              <span className="dm-row-text">
                <span className="dm-row-label">
                  {def.label}
                  {isSub && <span className="dm-of">of the {def.parent}</span>}
                </span>
                <span className="dm-row-subtext">{def.sub}</span>
              </span>
              <span className="dm-stepper">
                <button type="button" aria-label={`One fewer ${def.label}`} disabled={counts[key] === 0}
                  onClick={() => actionIds[`${key}_dec`] && onAction(actionIds[`${key}_dec`])}>−</button>
                <span className="dm-count" aria-label={`${counts[key]} ${def.label}`}>{counts[key]}</span>
                <button type="button" aria-label={`One more ${def.label}`} disabled={atCap}
                  onClick={() => actionIds[`${key}_inc`] && onAction(actionIds[`${key}_inc`])}>+</button>
              </span>
            </div>
          );
        })}
      </div>
      <div>
        <div className="dm-allergy-q">Anything to avoid?</div>
        <div className="dm-allergy-chips">
          {AVOID_OPTIONS.map((value) => {
            const id = actionIds[`avoid_${value}`];
            return id && <button key={value} type="button" className="dm-allergy-chip dm-avoid"
              aria-pressed={avoids(constraints, value)} onClick={() => onAction(id)}>No {value}</button>;
          })}
        </div>
      </div>
      <div>
        <div className="dm-allergy-q">Any allergies?</div>
        <div className="dm-allergy-chips">
          {ALLERGY_OPTIONS.map((opt) => {
            const active = on.has(opt.value);
            const locked = active && (lockedAllergies ?? []).includes(opt.value);
            return (
              <button key={opt.value} type="button" aria-pressed={active} disabled={locked}
                aria-label={locked ? `${opt.label} allergy, on hold until your server checks` : undefined}
                title={locked ? "On hold until your server checks the allergy" : undefined}
                className={`dm-allergy-chip${active ? " dm-allergy-on ms-pop" : ""}${locked ? " dm-allergy-locked" : ""}`}
                onClick={() => actionIds[`allergy_${opt.value}`] && onAction(actionIds[`allergy_${opt.value}`])}>
                {active && (
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6z" /></svg>
                )}
                {opt.label}
              </button>
            );
          })}
        </div>
        {(lockedAllergies ?? []).some((v) => on.has(v)) && (
          <p className="dm-allergy-locked-note">
            {(lockedAllergies ?? []).filter((v) => on.has(v)).map((v) => ALLERGY_OPTIONS.find((o) => o.value === v)?.label ?? v).join(", ")}
            {" "}is on hold until your server checks the allergy.
            <br />Tapped by mistake? Ask your server to remove it.
          </p>
        )}
      </div>
      <button type="button" className="dm-done" disabled={!status.ok}
        onClick={() => actionIds.done && onAction(actionIds.done)}>Done</button>
    </section>
  );
}
