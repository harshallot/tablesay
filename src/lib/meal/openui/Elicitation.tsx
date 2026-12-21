// ChoiceChips, PartySize, SpiceLevel and BudgetPicker faces, matched to
// docs/v4/codex/canvas/{ChoiceChips,PartySize,SpiceLevel,BudgetPicker}.dc.html.
// The host owns every label, action id and count; this file only lays the issued
// options out and adds decorative, aria-hidden artwork around them. Button text,
// data-action, data-state and aria-pressed are exactly what the registry passes in.
import { Fragment, useId, type ReactNode } from "react";

export type QuestionName = "ChoiceChips" | "PartySize" | "SpiceLevel" | "BudgetPicker";
export interface QuestionFact {
  prompt: string;
  state?: string;
  mode?: "head" | "table";
  adults?: number;
  kids?: number;
  selected?: string[];
  confirm?: string;
}
export interface QuestionOption {
  id: string;
  label: string;
  state: "available" | "selected" | "confirm" | "change";
  pressed?: boolean;
}

const Tick = ({ className = "q-tick" }: { className?: string }) => (
  <svg className={className} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path className="ms-draw" d="M5 12l5 5 9-10" />
  </svg>
);

const FlamePath = "M12 3c1 4 5 6 5 11a5 5 0 0 1-10 0c0-3 2-4 2-7 1 1 2 3 3 4 0-3-1-5 0-8z";
// Canvas INK ramp for none / mild / medium / hot (extreme is reference artwork only).
const HEAT_INK = ["#C0391F", "#984719", "#b94a10", "#c83715"];
const LEVELS = ["none", "mild", "medium", "hot"] as const;

function confirmedInk(prompt: string) {
  const p = prompt.toLowerCase();
  if (/medium/.test(p)) return HEAT_INK[2];
  if (/mild|low heat/.test(p)) return HEAT_INK[1];
  if (/spicy|hot|high heat/.test(p)) return HEAT_INK[3];
  return HEAT_INK[0];
}

const TOPIC: Record<QuestionName, string> = {
  ChoiceChips: "Your answer",
  PartySize: "At the table",
  SpiceLevel: "Spice",
  BudgetPicker: "Budget",
};

/** The folded summary row every question lands in once confirmed. */
function ConfirmedBadge({ name, prompt }: { name: QuestionName; prompt: string }) {
  const spice = name === "SpiceLevel";
  return (
    <span aria-hidden="true" className="q-badge ms-pop" style={spice ? { background: confirmedInk(prompt) } : undefined}>
      {spice ? (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d={FlamePath} /></svg>
      ) : (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3"
          strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path className="ms-draw" d="M5 12l5 5 9-10" /></svg>
      )}
    </span>
  );
}

// ---------- PartySize artwork ----------

function PartyDecor({ adults, kids }: { adults: number; kids: number }) {
  const total = adults + kids;
  const flip = total % 2 ? "A" : "B";
  const shown = Math.min(total, 12);
  const kidShown = Math.min(kids, shown);
  let quip = "Perfect for sharing plates.";
  if (total === 1) quip = "A table for one. Treat yourself.";
  else if (total === 2) quip = "A table for two. Lovely.";
  else if (total >= 10) quip = "Big table! I will ask them to join two.";
  else if (total >= 6) quip = "A proper gang. Sharing platters it is.";
  if (kids > 0 && total < 10) quip += " Small portions noted.";
  return (
    <>
      <div aria-hidden="true" className="ps-card" />
      <div aria-hidden="true" className="ps-number">
        <div key={adults} className={`ps-count ps-bump${adults % 2 ? "A" : "B"}`}>{adults}</div>
        <div className="ps-word">{adults === 1 ? "adult" : "adults"}</div>
      </div>
      <div aria-hidden="true" className="ps-people" key={total}>
        {Array.from({ length: shown }, (_, i) => {
          const kid = i >= shown - kidShown;
          const s = kid ? 18 : 24;
          return (
            <span key={i} className={i === shown - 1 ? `ps-person ps-hop${flip}` : "ps-person"}>
              <svg width={s} height={s} viewBox="0 0 24 24" fill={kid ? "#d98d1c" : "#2b1a12"} aria-hidden="true">
                <circle cx="12" cy="7" r="4" /><path d="M4 21a8 8 0 0 1 16 0z" />
              </svg>
            </span>
          );
        })}
        {total > 12 && <span className="ps-more">+{total - 12}</span>}
      </div>
      <div aria-hidden="true" className="ps-quip"><span key={quip} className={`ps-quip${flip}`}>{quip}</span></div>
      <div aria-hidden="true" className="ps-kids-card" />
      <div aria-hidden="true" className="ps-kids-label">
        <span>Kids among them</span>
        <span>Under 10, smaller portions</span>
      </div>
      <div aria-hidden="true" className="ps-kids-count">{kids}</div>
    </>
  );
}

// ---------- SpiceLevel artwork ----------

// Chilli paths lifted from the canvas createSpiceArt drawing (one pepper, origin at its crown).
const CHILLI_BODY = "M-23 -29C-25 -60 22 -61 25 -32C31 11 4 43 -38 51Q-51 53 -42 44C-17 20 -22 -3 -23 -29";
const CHILLI_INNER = "M-22 -28C-25 -52 12 -57 15 -29C20 8 -5 37 -41 49C-47 50 -44 46 -39 41C-17 19 -21 -6 -22 -28";
const CHILLI_CROWN = "M-24 -27C-25 -42 -16 -52 -3 -51C-3 -61 1 -69 9 -73Q17 -75 16 -66Q5 -61 5 -51C20 -50 25 -38 25 -26Q14 -29 9 -36Q7 -29 -1 -25Q-8 -28 -11 -36Q-15 -30 -24 -27";
const CHILLI_CROWN_LIT = "M-23 -33Q-20 -51 -2 -51Q-1 -66 10 -72Q15 -72 13 -69Q0 -61 2 -48Q-5 -45 -3 -31Q-10 -35 -11 -42Z";

function SpiceArt({ level }: { level: number }) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const peppers = level; // none 0, mild 1, medium 2, hot 3, as in the canvas art
  const scale = [0, 1.15, 1, 0.94][level] ?? 1;
  const flame = level >= 2;
  return (
    <div aria-hidden="true" className="sp-art" data-level={LEVELS[level]}>
      <svg viewBox="0 0 360 196" aria-hidden="true" focusable="false">
        <defs>
          <linearGradient id={`${uid}-body`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#dd2414" /><stop offset=".55" stopColor="#ba1411" /><stop offset="1" stopColor="#891515" />
          </linearGradient>
          <linearGradient id={`${uid}-inner`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#ff6e33" /><stop offset=".55" stopColor="#ff351a" /><stop offset="1" stopColor="#ef1d11" />
          </linearGradient>
          <linearGradient id={`${uid}-flame`} x1="0" y1="1" x2="0" y2="0">
            <stop offset="0" stopColor="#ffbd28" /><stop offset=".55" stopColor="#ff771d" /><stop offset="1" stopColor="#ff4123" />
          </linearGradient>
          <radialGradient id={`${uid}-glow`}>
            <stop offset="0" stopColor="#ffab19" stopOpacity=".55" /><stop offset=".6" stopColor="#ff9823" stopOpacity=".18" />
            <stop offset="1" stopColor="#ff971e" stopOpacity="0" />
          </radialGradient>
        </defs>
        <ellipse cx="180" cy="182" rx={40 + level * 10} ry="6" fill="#784724" opacity=".12" />
        {flame && (
          <g className="sp-flame" style={{ transformOrigin: "180px 178px" }}>
            <ellipse cx="180" cy="112" rx={level === 3 ? 104 : 82} ry={level === 3 ? 86 : 66} fill={`url(#${uid}-glow)`} />
            <g transform={`translate(180 184) scale(${level === 3 ? 5.6 : 4.4}) translate(-12 -21)`}>
              <path d={FlamePath} fill={`url(#${uid}-flame)`} opacity=".92" />
              <path d={FlamePath} fill="#ffd332" opacity=".75" transform="translate(2.4 4.6) scale(.8)" />
              <path d={FlamePath} fill="#fff7c8" opacity=".85" transform="translate(4.2 8.4) scale(.62)" />
            </g>
          </g>
        )}
        {level === 0 && (
          <g className="sp-leaf" transform="translate(180 118) scale(.92)">
            <path d="M-46 42Q-85 -42 54 -61Q74 52 -46 42" fill="#378544" />
            <path d="M-46 42L54 -61Q74 52 -46 42" fill="#19623e" />
            <path d="M-57 53L32 -37M-25 20L-27 -11M-25 20L7 17M2 -7L3 -28M2 -7L29 -10" fill="none" stroke="#afd672"
              strokeWidth="5" strokeLinecap="round" />
          </g>
        )}
        {Array.from({ length: peppers }, (_, i) => {
          const d = i - (peppers - 1) / 2;
          const x = 186 + d * 56;
          const y = 132 + 10 * d * d - 4 * peppers;
          return (
            <g key={i} transform={`translate(${x} ${y}) rotate(${(0.12 + d * 0.08) * 57.3}) scale(${0.92 * scale} ${scale})`}>
             <g className="sp-chilli ms-pop" style={{ animationDelay: `${i * 65}ms` }}>
              <path d={CHILLI_BODY} fill={`url(#${uid}-body)`} />
              <path d={CHILLI_INNER} fill={`url(#${uid}-inner)`} />
              <path d="M-14 -24C-13 -31 -6 -31 -7 -24Q-7 -15 -10 -7Q-14 -3 -14 -9Z" fill="#ffd4a1" />
              <ellipse cx="-14" cy="0" rx="2" ry="3" fill="#ffb46e" />
              <path d={CHILLI_CROWN} fill="#0b4933" />
              <path d={CHILLI_CROWN_LIT} fill="#33813c" />
              <path d="M-15 -42Q-10 -49 -4 -47Q-11 -44 -15 -42" fill="#b0d765" />
              {level === 3 && (
                <g className="sp-rim" fill="none" stroke="#ffca42" strokeWidth="2.7" strokeLinejoin="round">
                  <path d={CHILLI_BODY} /><path d={CHILLI_CROWN} />
                </g>
              )}
             </g>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

// ---------- BudgetPicker artwork ----------

const THALI_SLOTS = [
  { k: "dal", x: 148, y: 78 }, { k: "roti", x: 286, y: 128 }, { k: "sabzi", x: 236, y: 62 },
  { k: "rice", x: 188, y: 138 }, { k: "raita", x: 314, y: 86 }, { k: "jamun", x: 100, y: 120 },
] as const;
const KATORI_FOOD: Record<string, [string, string, string]> = {
  dal: ["#ffd768", "#f0a823", "#d98a12"],
  sabzi: ["#9cc356", "#5f9131", "#3f6d1e"],
  raita: ["#ffffff", "#f6eadb", "#e5ceb4"],
  jamun: ["#e9a14a", "#c47423", "#c47423"],
};
const BUDGET_QUIPS = [
  "A snack-and-share kind of round.",
  "A proper meal, nicely done.",
  "Feast mode. The kitchen salutes you.",
];

function ThaliItem({ k, uid }: { k: string; uid: string }) {
  if (k === "roti") return (
    <g>
      <ellipse cx="2" cy="10" rx="38" ry="9" fill="#5a370f" opacity=".22" />
      <ellipse cx="0" cy="4" rx="37" ry="15" fill={`url(#${uid}-roti)`} />
      <ellipse cx="0" cy="-2" rx="37" ry="15" fill={`url(#${uid}-roti)`} />
      {[[-14, -4], [9, -6], [18, 0], [-4, 2], [-22, 1], [4, -9]].map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r="2.2" fill="#96551e" opacity=".45" />
      ))}
      <ellipse cx="-8" cy="-7" rx="12" ry="3" fill="#fff0c8" opacity=".5" />
    </g>
  );
  if (k === "rice") return (
    <g>
      <ellipse cx="0" cy="10" rx="34" ry="8" fill="#5a370f" opacity=".2" />
      <path d="M-32 6C-30 -14 -12 -22 0 -22C12 -22 30 -14 32 6A32 9 0 0 1 -32 6Z" fill={`url(#${uid}-rice)`} />
      <ellipse cx="4" cy="-20" rx="3.4" ry="1.8" fill="#4e9a3b" />
      <ellipse cx="-1" cy="-19" rx="2.4" ry="1.3" fill="#6fb24f" />
    </g>
  );
  return (
    <g>
      <ellipse cx="0" cy="19" rx="28" ry="6" fill="#5a370f" opacity=".25" />
      <path d="M-30 0C-29 16 -15 21 0 21C15 21 29 16 30 0Z" fill={`url(#${uid}-steel)`} />
      <ellipse cx="0" cy="0" rx="30" ry="11" fill="#efe2d4" />
      <ellipse cx="0" cy="1" rx="26" ry="8.6" fill={`url(#${uid}-${k})`} />
      {k === "dal" && <>
        <ellipse cx="-6" cy="-1" rx="9" ry="2.6" fill="#fff6c8" opacity=".55" />
        {[[-12, 2], [5, 3], [11, -1], [-3, 4]].map(([x, y], i) => <circle key={i} cx={x} cy={y} r="1.1" fill="#b8321a" />)}
        {[[8, 1], [-9, -2], [1, -3]].map(([x, y], i) => <circle key={i} cx={x} cy={y} r="1.4" fill="#3f8a2e" />)}
      </>}
      {k === "sabzi" && [[-10, 0], [6, 2], [12, -2], [-2, -3]].map(([x, y], i) => (
        <rect key={i} x={x} y={y} width="3.6" height="3" fill="#e8792b" />
      ))}
      {k === "raita" && [[-9, 1], [4, -2], [12, 2], [-2, 4]].map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r="1.3" fill="#4e9a3b" />
      ))}
      {k === "jamun" && [[-8, -2], [8, -1]].map(([x, y], i) => (
        <g key={i}>
          <ellipse cx={x} cy={y - 2} rx="8" ry="7.5" fill="#5a2210" />
          <ellipse cx={x - 3} cy={y - 6} rx="2.4" ry="1.6" fill="#ffe6be" opacity=".8" />
        </g>
      ))}
      <path d="M-29 0A29 10.4 0 0 1 29 0" fill="none" stroke="#ffffff" strokeWidth="1.5" strokeLinecap="round" opacity=".95" />
    </g>
  );
}

function BudgetArt({ tier }: { tier: number }) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const count = [2, 4, 6][tier] ?? 2; // light: dal + roti; proper meal adds bowls; feast is the full thali
  const feast = tier === 2;
  return (
    <div aria-hidden="true" className="bp-art">
      <svg viewBox="0 0 420 200" aria-hidden="true" focusable="false">
        <defs>
          <linearGradient id={`${uid}-plate`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#f8e3a3" /><stop offset=".45" stopColor="#dcae4c" />
            <stop offset=".8" stopColor="#a8771f" /><stop offset="1" stopColor="#7d5416" />
          </linearGradient>
          <linearGradient id={`${uid}-well`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#a87a25" /><stop offset=".45" stopColor="#d9b255" />
            <stop offset=".8" stopColor="#f2d78c" /><stop offset="1" stopColor="#f8e3a6" />
          </linearGradient>
          <linearGradient id={`${uid}-steel`} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#8a7464" /><stop offset=".3" stopColor="#faf3ea" />
            <stop offset=".55" stopColor="#d2bca6" /><stop offset="1" stopColor="#6b5446" />
          </linearGradient>
          <linearGradient id={`${uid}-roti`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#f6dba0" /><stop offset=".6" stopColor="#dfae5f" /><stop offset="1" stopColor="#c98f3e" />
          </linearGradient>
          <radialGradient id={`${uid}-rice`} cx=".35" cy=".3" r=".9">
            <stop offset="0" stopColor="#ffffff" /><stop offset=".6" stopColor="#f6eadb" /><stop offset="1" stopColor="#e5ceb4" />
          </radialGradient>
          {Object.entries(KATORI_FOOD).map(([k, stops]) => (
            <linearGradient key={k} id={`${uid}-${k}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor={stops[0]} /><stop offset=".6" stopColor={stops[1]} /><stop offset="1" stopColor={stops[2]} />
            </linearGradient>
          ))}
        </defs>
        <ellipse cx="212" cy="124" rx="160" ry="78" fill="#784724" opacity=".13" />
        <ellipse cx="210" cy="108" rx="154" ry="80" fill={`url(#${uid}-plate)`} />
        <ellipse cx="210" cy="110" rx="136" ry="68" fill={`url(#${uid}-well)`} />
        <ellipse cx="210" cy="111" rx="104" ry="51" fill="none" stroke="#966923" strokeWidth="1.2" opacity=".35" />
        <path d="M74 142A147 75 0 0 1 120 44" fill="none" stroke="#fffae4" strokeWidth="3" strokeLinecap="round" opacity=".9" />
        <path d="M300 60A132 65 0 0 1 340 96" fill="none" stroke="#fffae4" strokeWidth="2" strokeLinecap="round" opacity=".45" />
        {feast && <ellipse className="bp-shine" cx="210" cy="108" rx="150" ry="78" fill="none"
          stroke="#fffce6" strokeWidth="3.5" strokeLinecap="round" strokeDasharray="90 720" />}
        {THALI_SLOTS.slice(0, count).map((s, i) => (
          <g key={s.k} transform={`translate(${s.x} ${s.y}) scale(1.24)`}>
            <g className={`bp-drop${i % 2 ? "B" : "A"}`} style={{ animationDelay: `${i * 90}ms` }}>
              <ThaliItem k={s.k} uid={uid} />
            </g>
          </g>
        ))}
        {feast && (
          <g fill="none" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round">
            {[138, 148, 158].map((x, j) => (
              <path key={x} className="bp-steam" style={{ animationDelay: `${j * 0.55}s` }}
                d={`M${x} 62Q${x - 5} 50 ${x} 40Q${x + 5} 30 ${x} 20`} />
            ))}
          </g>
        )}
        {feast && [[72, 70], [348, 64], [86, 156], [330, 160], [210, 28]].map(([x, y], i) => (
          <path key={i} className="bp-star" style={{ animationDelay: `${0.25 + i * 0.12}s`, transformOrigin: `${x}px ${y}px` }}
            transform={`translate(${x} ${y})`} fill="#fff6c8"
            d="M0 -9Q1 -1 9 0Q1 1 0 9Q-1 1 -9 0Q-1 -1 0 -9Z" />
        ))}
      </svg>
    </div>
  );
}

// ---------- the face ----------

export function QuestionFace({ name, className, fact, options, onPick }: {
  name: QuestionName;
  className: string;
  fact: QuestionFact;
  options: QuestionOption[];
  onPick: (id: string) => void;
}) {
  const state = fact.state ?? "single";
  const confirmed = state === "confirmed";
  const multi = name === "ChoiceChips" && state === "multi";
  const level = Math.max(0, LEVELS.indexOf(state as (typeof LEVELS)[number]));
  const tier = state === "feast" ? 2 : state === "proper-meal" ? 1 : 0;

  const button = (o: QuestionOption): ReactNode => {
    let content: ReactNode = o.label;
    if (name === "ChoiceChips" && o.state !== "confirm" && o.state !== "change" && !o.id.endsWith("_skip")) {
      content = multi ? (
        <>{o.state === "selected" && <Tick className="q-tick q-tick-gold" />}<span>{o.label}</span></>
      ) : (
        <>
          <span className="q-option-label">{o.label}</span>
          <span aria-hidden="true" className="q-mark">{o.state === "selected" && <Tick />}</span>
        </>
      );
    } else if (name === "PartySize" && /_(adults|kids)_(dec|inc)$/.test(o.id)) {
      content = (
        <>
          <span className="q-sr">{o.label}</span>
          <span aria-hidden="true" className="q-glyph">{o.id.endsWith("_dec") ? "−" : "+"}</span>
        </>
      );
    }
    return (
      <button key={o.id} type="button" className="question-option" data-action={o.id} data-state={o.state}
        aria-pressed={o.pressed} onClick={() => onPick(o.id)}>{content}</button>
    );
  };

  let decor: ReactNode = null;
  if (!confirmed && name === "PartySize") decor = <PartyDecor adults={fact.adults ?? 4} kids={fact.kids ?? 0} />;
  if (!confirmed && name === "SpiceLevel") decor = (
    <>
      <SpiceArt level={level} />
      <div aria-hidden="true" className="sp-track" />
      <div aria-hidden="true" className="sp-dots">
        {LEVELS.map((l, i) => <span key={l} className={i < level ? "sp-dot sp-dot-on" : "sp-dot"} />)}
      </div>
      <div aria-hidden="true" className="sp-thumb" />
    </>
  );
  if (!confirmed && name === "BudgetPicker") decor = (
    <>
      <div aria-hidden="true" className="bp-mode-bg" />
      <BudgetArt tier={tier} />
      <div aria-hidden="true" className="bp-quip">
        <span key={tier} className={`bp-quip${tier % 2 ? "A" : "B"}`}>{BUDGET_QUIPS[tier]}</span>
      </div>
    </>
  );

  // In multi, a zero-height break pushes Skip / Done onto their own footer row.
  const footerAt = multi ? options.findIndex((o) => o.state === "confirm" || o.id.endsWith("_skip")) : -1;

  return (
    <section className={className} data-state={state} aria-label={fact.prompt}
      data-mode={fact.mode} data-adults={fact.adults} data-kids={fact.kids}>
      {confirmed && <ConfirmedBadge name={name} prompt={fact.prompt} />}
      {confirmed && <span aria-hidden="true" className="q-topic">{TOPIC[name]}</span>}
      <p className="question-prompt">{fact.prompt}</p>
      {!confirmed && name === "ChoiceChips" && (
        <div aria-hidden="true" className="q-hint">{multi ? "Pick as many as you like" : "Pick one, or just say it"}</div>
      )}
      <div className="question-options">
        {decor}
        {options.map((o, i) => (
          <Fragment key={o.id}>
            {i === footerAt && <div aria-hidden="true" className="q-break" />}
            {button(o)}
          </Fragment>
        ))}
      </div>
    </section>
  );
}
