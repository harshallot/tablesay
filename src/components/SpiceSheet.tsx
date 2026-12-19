"use client";
// "Kitna teekha?": the supplied SpiceSlider, unchanged. The slider's value is a local draft; the menu
// changes only on Apply. No preference clears the filter. The slider's first picture is only a preview.
import { useEffect, useRef, useState } from "react";
import SpiceSlider from "./MenuSagarSpice/SpiceSlider";
import { MENU_HEAT, type MenuHeat } from "@/lib/spice";

export default function SpiceSheet({ value, onApply, onClose }: { value: MenuHeat | null; onApply: (v: MenuHeat | null) => void; onClose: () => void }) {
  const [draft, setDraft] = useState<MenuHeat>(value ?? "mild");
  const backRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    backRef.current?.focus();
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);

  return (
    <div className="sheet-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet spice-sheet" role="dialog" aria-modal="true" aria-labelledby="spice-title">
        <div className="sheet-grab" aria-hidden="true" />
        <div className="sheet-head">
          <h2 id="spice-title">Kitna teekha?</h2>
          <button ref={backRef} className="link" onClick={onClose}>Close</button>
        </div>
        <SpiceSlider value={draft} onChange={(l) => setDraft(l as MenuHeat)} levels={MENU_HEAT} label="Kitna teekha?" />
        <div className="note-actions spice-actions">
          <button className="btn-talk" onClick={() => onApply(draft)}>Apply</button>
          <button className="btn-type" onClick={() => onApply(null)}>No preference</button>
        </div>
      </div>
    </div>
  );
}
