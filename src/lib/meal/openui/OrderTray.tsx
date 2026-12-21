import { DietMark } from "@/components/marks";
import { DISH_BY_ID } from "../../../data/menu";
import { audiencesLabel } from "../labels";
import { formatPaise, lineAmount } from "../money";
import { lanes, totals } from "../project";
import type { Line, Meal } from "../types";

function summary(meal: Meal) {
  const { totalPaise, heldPaise } = totals(meal);
  const n = meal.party.total;
  return {
    table: n ? `For ${n} · Table ${meal.table}` : `Table ${meal.table}`,
    total: formatPaise(totalPaise),
    each: n ? formatPaise(Math.round(totalPaise / (100 * n)) * 100) : null,
    held: heldPaise ? `${formatPaise(heldPaise)} on hold, not counted` : null,
  };
}

export function MiniTray({ meal, onOpen }: { meal: Meal; onOpen: () => void }) {
  if (!meal.lines.length) return null;
  const { table, total, each, held } = summary(meal);
  const count = meal.lines.reduce((n, line) => line.status === "held" ? n : n + line.qty, 0);
  return (
    <div className="ot-mini">
      <button type="button" className="ot-bar ot-rise" aria-haspopup="dialog" onClick={onOpen}>
        <span className="ot-bag" aria-hidden="true">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M5 8h14l-1 12H6zM9 8V6a3 3 0 0 1 6 0v2" />
          </svg>
          <span className="ot-badge" key={count}>{count}</span>
        </span>
        <span className="ot-caption" aria-live="polite" aria-atomic="true">
          <strong>{table}</strong>
          {count > 0 && <span>{count} {count === 1 ? "item" : "items"} · {total}{each && <> · <span className="ot-each">≈{each} each</span></>}</span>}
          {held && <span>{held}</span>}
        </span>
        <span className="ot-view">View round</span>
      </button>
    </div>
  );
}

function EmptyTray() {
  return (
    <section className="ot-empty">
      <svg width="88" height="64" viewBox="0 0 88 64" aria-hidden="true">
        <ellipse cx="44" cy="40" rx="40" ry="18" fill="#f6eadb" />
        <ellipse cx="44" cy="38" rx="30" ry="12" fill="var(--ts-chai)" stroke="var(--ts-line)" />
        <path d="M10 20v10M14 20v10M12 30v20M78 18c-4 2-4 8-4 12h4v20" stroke="#d9b994" strokeWidth="2.4" fill="none" strokeLinecap="round" />
      </svg>
      <h2>The table is still empty</h2>
      <p>Tell me what you are craving, or ask what is good today.</p>
    </section>
  );
}

function Ticket({ confirmed }: { confirmed: boolean }) {
  return confirmed ? (
    <div role="status" className="ot-confirmed ot-rise">
      <span className="ot-seal" aria-hidden="true">
        <span className="ot-spark" />
        <svg className="ot-bell" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 21h4" />
        </svg>
      </span>
      <strong>Confirmed by your server</strong>
    </div>
  ) : (
    <div role="status" className="ot-waiting">
      <span>
        <svg className="ot-ticket" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6" />
        </svg>
        Waiting for your server
      </span>
      <span aria-hidden="true"><span className="ot-fill" /></span>
    </div>
  );
}

// Editing and confirming a send are mutually exclusive. A confirmation applies to one meal snapshot.
export type TrayMode = "view" | "edit" | { reviewed: Meal };

type TrayProps = {
  meal: Meal;
  glow: string[];
  mode: TrayMode;
  onStep: (line: Line, delta: -1 | 1) => void;
  onMode: (mode: TrayMode) => void;
  onSend: (roundId: string) => void;
};

export function OrderReceipt({ meal, glow, mode, onStep, onMode, onSend }: TrayProps) {
  if (!meal.lines.length) return <EmptyTray />;
  const editing = mode === "edit";
  const armed = typeof mode === "object" && mode.reviewed === meal;
  const { table, total, each, held } = summary(meal);
  const rounds = meal.rounds.filter((r) => meal.lines.some((l) => l.roundId === r.roundId && l.status !== "held"));
  const draft = rounds.findLast((r) => r.channel === "draft");
  const canSend = draft && meal.lines.some((l) => l.roundId === draft.roundId && l.status === "proposed");
  // A previous round can still be with the server when the next draft starts.
  const waiting = rounds.some((r) => r.channel === "shown");
  const confirmed = rounds.length > 0 && rounds.every((r) => r.channel === "confirmed");
  return (
    <section className="ot-receipt" aria-label="Round details">
      <div className={`ot-stitch ${confirmed ? "ot-green" : draft ? "ot-draft" : "ot-gold"}`}>
        <div className="ot-heading">
          <h2>{confirmed ? "Sent! Sit back." : "Here is your round"}</h2>
          <span><strong>{table}</strong>{draft && <span>Not sent yet</span>}</span>
        </div>
        <div>
          {lanes(meal).map((lane) => (
            <section className="ot-lane" key={lane.key}>
              <h3>For {audiencesLabel(meal, lane.audienceIds)}</h3>
              <ul>
                {lane.lines.map((l) => {
                  const dish = DISH_BY_ID[l.dishId];
                  const channel = meal.rounds.find((r) => r.roundId === l.roundId)?.channel;
                  const showStepper = editing && dish && channel === "draft" && l.status !== "held";
                  const status = l.status === "held" ? "On hold" : rounds.length > 1 &&
                    (channel === "confirmed" ? "Confirmed" : channel === "shown" ? "With your server" : null);
                  const note = [l.prep === "vegan" && "Vegan", l.note, status].filter(Boolean).join(" · ");
                  return (
                    <li key={l.lineId} className={glow.includes(l.lineId) ? "glow" : undefined}>
                      {dish && <DietMark dish={dish} />}
                      <span className="ot-dish">
                        {!showStepper && <><strong>{l.qty}×</strong>{" "}</>}{dish?.name}
                        {note && <small>{note}</small>}
                      </span>
                      {showStepper && (
                        <span className="ot-stepper">
                          <button type="button" aria-label={`One less ${dish.name}`} onClick={() => onStep(l, -1)}>−</button>
                          <span aria-live="polite">{l.qty}</span>
                          <button type="button" aria-label={`One more ${dish.name}`} onClick={() => onStep(l, 1)}>+</button>
                        </span>
                      )}
                      <span className="ot-amount">{formatPaise(lineAmount(l.pricePaise, l.qty))}</span>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
        <div className="ot-total" aria-live="polite" aria-atomic="true">
          <span><strong>Total</strong>{each && <small>About {each} each, before taxes</small>}{held && <small>{held}</small>}</span>
          <span className="ot-amount">{total}</span>
        </div>
        {canSend && (
          <div className="ot-actions">
            <button type="button" onClick={() => armed ? onSend(draft.roundId) : onMode({ reviewed: meal })}>
              {armed ? `Yes, send ${draft.title}` : "Send to your server"}
            </button>
            <button type="button" onClick={() => onMode(armed || editing ? "view" : "edit")}>
              {armed ? "Not yet" : editing ? "Done editing" : "Change something"}
            </button>
          </div>
        )}
        {(waiting || confirmed) && <Ticket confirmed={confirmed} />}
      </div>
    </section>
  );
}
