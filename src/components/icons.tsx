// Line icons and the serving-hand illustration, drawn in one tamarind stroke.
export const Heart = ({ on }: { on?: boolean }) => (
  <svg viewBox="0 0 24 24" aria-hidden="true" fill={on ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
    <path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" />
  </svg>
);
export const Mic = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
    <rect x="9" y="3" width="6" height="11" rx="3" />
    <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
  </svg>
);
export const Pencil = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
    <path d="M4 20h4L19 9l-4-4L4 16v4z" />
  </svg>
);
export const Search = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
    <circle cx="11" cy="11" r="6" />
    <path d="M16 16l4 4" />
  </svg>
);

/** A serving hand lifting a cloche, in a single stroke. */
export const ServingHand = ({ className }: { className?: string }) => (
  <svg className={className} viewBox="0 0 96 96" role="img" aria-label="A serving hand with a covered dish" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
    <path d="M46 18a3 3 0 1 1 4 0M22 50c0-15 11.5-26 26-26s26 11 26 26M16 50h64M24 56c6 3 14 4 22 3l10-1c4 0 5 4 1 5l-11 2M30 57l-12 9c-3 2-4 6-2 8l4 4M58 62c6-2 12-5 16-8 3-2 6 1 4 4-5 6-15 13-28 15-9 1-18 0-24-3" />
  </svg>
);

/** Craving prompts for dishes with no photo. */
export const CRAVING_ART: Record<string, React.ReactNode> = {
  crispy: (
    <svg viewBox="0 0 96 96" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20 60l12-26 14 18 10-22 18 30M16 70h64M40 24l2-6M52 22l3-5M62 28l4-4" />
    </svg>
  ),
  tandoor: (
    <svg viewBox="0 0 96 96" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="M26 34h44l-6 44H32zM34 34c0-6 6-10 14-10s14 4 14 10M40 18c-2 3 2 5 0 8M50 14c-2 3 2 5 0 8M60 18c-2 3 2 5 0 8M36 50h24M38 62h20" />
    </svg>
  ),
  mild: (
    <svg viewBox="0 0 96 96" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="M18 48h60c0 16-13 26-30 26S18 64 18 48zM30 40c4-4 8-4 12 0s8 4 12 0 8-4 12 0M40 74l-2 6h20l-2-6" />
    </svg>
  ),
  any: (
    <svg viewBox="0 0 96 96" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="M16 58h64M22 58c0-14 12-24 26-24s26 10 26 24M48 28v6M40 66l-4 10M56 66l4 10" />
    </svg>
  ),
};
export const Check = () => (
  <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="icon-check">
    <circle cx="12" cy="12" r="9" />
    <path d="M8 12.5l2.7 2.7L16 9.8" />
  </svg>
);
export const Plus = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
    <path d="M12 5v14M5 12h14" />
  </svg>
);
export const Minus = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
    <path d="M5 12h14" />
  </svg>
);
