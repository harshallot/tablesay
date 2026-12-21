// Recordings of stage A replies, kept small: nulls, empty lists and a transcript that repeats the typed input are
// left out, and put back exactly on reading. The file format in tests/fixtures/v4/replies/ is the full reply.
import type { StageAReply } from "../schema";

const empty = (v: unknown) => v === null || (Array.isArray(v) && v.length === 0);

function strip(o: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) if (!empty(v)) out[k] = v;
  return out;
}

export function minifyReply(r: StageAReply, typed: string | null): Record<string, unknown> {
  const m = strip({ ...r, audiences: r.audiences.map((a) => strip(a)), changes: r.changes.map((c) => strip(c)) });
  if (typed !== null && r.transcript === typed) delete m.transcript;
  if (r.next.focus === null && r.next.decision === null) delete m.next;
  else m.next = strip(r.next);
  if (r.conflict) m.conflict = r.conflict;
  return m;
}

const CHANGE_DEFAULTS = { for: [], phrase: null, qty: null, unit: null, course: null, taste: null, ingredient: null, targetRef: null, constraintType: null, value: null, strength: null, dependsOn: [], evidence: "" };
const AUDIENCE_DEFAULTS = { count: null, rules: [], of: [], evidence: "" };

export function expandReply(m: Record<string, unknown>, typed: string | null): StageAReply {
  const g = <T,>(k: string, d: T) => (k in m ? (m[k] as T) : d);
  return {
    status: g("status", "ok"),
    transcript: g("transcript", typed ?? ""),
    ...("unclear" in m ? { unclear: g("unclear", false) } : {}),
    ack: g("ack", null),
    partyTotal: g("partyTotal", null),
    audiences: g<Record<string, unknown>[]>("audiences", []).map((a) => ({ ...AUDIENCE_DEFAULTS, ...a })) as unknown as StageAReply["audiences"],
    changes: g<Record<string, unknown>[]>("changes", []).map((c) => ({ ...CHANGE_DEFAULTS, ...c })) as unknown as StageAReply["changes"],
    intents: g("intents", []),
    unresolved: g("unresolved", []),
    conflict: g("conflict", null),
    next: { focus: null, decision: null, ...g<Record<string, unknown>>("next", {}) } as StageAReply["next"],
  };
}
