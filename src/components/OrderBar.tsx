"use client";
import { barTotal, foodTotal, plateCount, useTable } from "@/lib/table";
import { hideToast, useToast } from "@/lib/toast";
import { money } from "./marks";

export function OrderBar({ onOpen }: { onOpen: () => void }) {
  const table = useTable();
  const toast = useToast();
  const count = plateCount(table);
  const total = foodTotal(table) + barTotal(table);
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
          <button className="order-btn" onClick={onOpen} aria-label={`Your order: ${count} items, ${money(total)} so far`}>
            <span>Your order <span className="sub">· {count} {count === 1 ? "item" : "items"}</span></span>
            <span className="num">{money(total)}</span>
          </button>
        </div>
      )}
    </div>
  );
}
