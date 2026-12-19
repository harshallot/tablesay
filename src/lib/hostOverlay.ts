"use client";
// A hosting badge or toolbar (a preview drawer, a "Powered by" badge) can sit over the bottom of the page and
// take taps meant for the order bar or a sheet's Add button. This measures any such element that is not part
// of the app and reserves its height at the bottom, so every fixed action stays tappable above it.
export function watchHostOverlay(app: HTMLElement): () => void {
  const root = document.documentElement;
  let raf = 0;
  const measure = () => {
    raf = 0;
    let reserve = 0;
    for (const el of Array.from(document.body.children)) {
      if (el === app || app.contains(el) || el.id === "__next" || el.tagName === "SCRIPT" || el.tagName === "NEXT-ROUTE-ANNOUNCER") continue;
      const st = getComputedStyle(el);
      if (st.display === "none" || st.visibility === "hidden") continue;
      const r = el.getBoundingClientRect();
      if (r.width < 8 || r.height < 8 || r.height > 220) continue;
      // Only something fixed to the bottom edge of the screen.
      if (r.bottom >= window.innerHeight - 24 && r.top > window.innerHeight * 0.55) reserve = Math.max(reserve, Math.ceil(window.innerHeight - r.top + 6));
    }
    root.style.setProperty("--host-reserve", `${reserve}px`);
  };
  const soon = () => { if (!raf) raf = requestAnimationFrame(measure); };
  const mo = new MutationObserver(soon);
  mo.observe(document.body, { childList: true, subtree: false, attributes: true, attributeFilter: ["style", "class"] });
  window.addEventListener("resize", soon);
  const t = window.setInterval(soon, 2000);
  soon();
  return () => { mo.disconnect(); window.removeEventListener("resize", soon); window.clearInterval(t); cancelAnimationFrame(raf); };
}
