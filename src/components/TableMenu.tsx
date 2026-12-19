"use client";
// The table chip. Starting over for the next group lives here, out of the way of ordering, with Undo.
import { useEffect, useRef, useState } from "react";
import { startFresh } from "@/lib/stores";
import { tableInUse, undo, useTable } from "@/lib/table";
import { showToast } from "@/lib/toast";

export function TableMenu({ label }: { label: string }) {
  const table = useTable();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", away);
    window.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", away);
      window.removeEventListener("keydown", esc);
    };
  }, [open]);
  const inUse = tableInUse(table);
  return (
    <div className="table-menu" ref={ref}>
      <button type="button" className="table-chip" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>{label}</button>
      {open && (
        <div className="table-pop" role="menu">
          <button
            type="button"
            role="menuitem"
            disabled={!inUse}
            onClick={() => {
              setOpen(false);
              const r = startFresh();
              if (r === false) return showToast("This phone couldn't start a new table just now. Your order is unchanged.");
              showToast("New table. Everything from before is cleared.", () => undo());
            }}
          >
            Start a new table
          </button>
          {!inUse && <p className="tiny muted">Nothing saved on this table yet.</p>}
        </div>
      )}
    </div>
  );
}
