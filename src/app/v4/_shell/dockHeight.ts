// The docked stack's live height, so the feed can pad its bottom by exactly that much and its last
// content can always scroll clear of the stack. Pure helpers plus one observer wiring, kept out of
// Shell.tsx so they can be unit-tested without next/font.

/** A measured height as whole pixels: never negative, never NaN, rounded up so padding never falls short. */
export function dockHeightPx(height: number | null | undefined): number {
  return typeof height === "number" && Number.isFinite(height) && height > 0 ? Math.ceil(height) : 0;
}

/** The CSS variable the feed's bottom padding reads, for the shell's style prop. */
export function dockHeightStyle(height: number | null | undefined): Record<string, string> {
  return { "--v4-dock-height": `${dockHeightPx(height)}px` };
}

type Measurable = { getBoundingClientRect: () => { height: number } };
type Observer = { observe: (el: Measurable) => void; disconnect: () => void };
type ObserverCtor = new (callback: () => void) => Observer;
type ResizeTarget = {
  addEventListener: (type: "resize", listener: () => void) => void;
  removeEventListener: (type: "resize", listener: () => void) => void;
};

/**
 * Report the element's height now and whenever it changes, deduped to whole pixels. Uses
 * ResizeObserver when there is one; without it (SSR, older browsers) it measures once and follows
 * window resizes. Returns the teardown. Safe to call with no element.
 */
export function observeDockHeight(
  el: Measurable | null | undefined,
  onChange: (heightPx: number) => void,
  env: { ResizeObserver?: ObserverCtor; window?: ResizeTarget } = {},
): () => void {
  if (!el) return () => {};
  let last = -1;
  const report = () => {
    const px = dockHeightPx(el.getBoundingClientRect().height);
    if (px !== last) {
      last = px;
      onChange(px);
    }
  };
  report();
  const RO = "ResizeObserver" in env ? env.ResizeObserver
    : typeof ResizeObserver !== "undefined" ? (ResizeObserver as unknown as ObserverCtor) : undefined;
  if (RO) {
    const observer = new RO(report);
    observer.observe(el);
    return () => observer.disconnect();
  }
  const win = env.window ?? (typeof window !== "undefined" ? window : undefined);
  if (!win) return () => {};
  win.addEventListener("resize", report);
  return () => win.removeEventListener("resize", report);
}
