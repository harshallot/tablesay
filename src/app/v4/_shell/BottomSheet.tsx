import { useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from "react";

type SheetKey = Pick<KeyboardEvent<HTMLDialogElement>, "key" | "shiftKey" | "currentTarget" | "preventDefault">;

export function sheetKeyDown(event: SheetKey, close: () => void) {
  if (event.key === "Escape") {
    event.preventDefault();
    close();
    return;
  }
  if (event.key !== "Tab") return;
  const dialog = event.currentTarget;
  const stops = Array.from(dialog.querySelectorAll<HTMLElement>(
    "button:enabled, input:enabled, select:enabled, textarea:enabled, a[href], [tabindex]",
  )).filter((el) => el.tabIndex >= 0 && el.getClientRects().length);
  const edge = event.shiftKey ? stops[0] : stops.at(-1);
  if (!edge || dialog.ownerDocument.activeElement === edge || dialog.ownerDocument.activeElement === dialog) {
    event.preventDefault();
    (event.shiftKey ? stops.at(-1) : stops[0])?.focus();
  }
}

/** showModal makes the rest of the page inert. Keep keyboard focus in the current set of controls. */
export function BottomSheet({ kind, onClose, children }: {
  kind: "menu" | "tray"; onClose: () => void; children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const opener = document.activeElement;
    dialog.showModal();
    dialog.querySelector<HTMLElement>("button:enabled")?.focus();
    return () => {
      dialog.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog ref={ref} className="v4-bottom-sheet" data-state="open" data-sheet={kind}
      aria-modal="true" aria-label={kind === "menu" ? "Menu" : "Your order"}
      onKeyDown={(event) => sheetKeyDown(event, onClose)}
      onCancel={(event) => { event.preventDefault(); onClose(); }}>
      <div className="sheet-backdrop" onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
        <div className={kind === "menu" ? "sheet v4-sheet" : "sheet ot-sheet"}>
          {children}
        </div>
      </div>
    </dialog>
  );
}
