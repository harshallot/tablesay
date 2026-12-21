"use client";
import { barTotal, foodTotal, plateCount, useTable } from "@/lib/table";
import { useStrings } from "@/lib/useLang";
import { hideToast, useToast } from "@/lib/toast";
import { money } from "./marks";
import { useAmountCue } from "@/lib/motion/feedback";

export function OrderBar({ onOpen }: { onOpen: () => void }) {
  const table = useTable();
  const toast = useToast();
  const s = useStrings();
  const count = plateCount(table);
  const total = foodTotal(table) + barTotal(table);
  const totalRef = useAmountCue<HTMLSpanElement>(total);
  return (
    <div className="order-bar">
      {toast && (
        <div className="toast" role="status" key={toast.id}>
          <span>{toast.text}</span>
          {toast.undo && (
            <button onClick={() => { toast.undo!(); hideToast(); }}>Undo</button>
          )}
        </div>
      )}
      {count > 0 && (
        <div className="order-bar-inner">
          <button className="order-btn" onClick={onOpen} aria-label={`${s.yourOrder}: ${s.items(count)}, ${money(total)}`}>
            <span>{s.yourOrder} <span className="sub">· {s.items(count)}</span></span>
            <span className="num" ref={totalRef}>{money(total)}</span>
          </button>
        </div>
      )}
    </div>
  );
}
