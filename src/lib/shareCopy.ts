// The line under a shared-plates plan, worked out from the plates in the plan and who is eating.
const amount = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/** "24 pieces · 18 to share (3 each) · 6 extra." */
export function pieceLine(total: number, each: number, eaters: number): string {
  const share = Math.min(total, Math.round(each * eaters));
  const extra = total - share;
  return `${total} pieces · ${share} to share (${amount(each)} each)${extra > 0 ? ` · ${extra} extra` : ""}.`;
}
