"use client";
// The first scan: masthead, help band, the text menu and the order bar. No model, voice, photos or
// fonts are waited on; the planner, the deck and the sheets load only when someone opens them.
import dynamic from "next/dynamic";
import { useCallback, useEffect, useState } from "react";
import { HelpBand } from "@/components/HelpBand";
import { MenuList } from "@/components/MenuList";
import { OrderBar } from "@/components/OrderBar";
import { RESTAURANT, type Dish } from "@/data/menu";
import type { RoundCourse } from "@/lib/candidates";
import { useLang, useStrings } from "@/lib/useLang";
import { getTable, hydrateTable, onNotice, useTable, type Prep } from "@/lib/table";
import { showToast } from "@/lib/toast";
import { asksForItems } from "@/lib/orderText";
import { planStore } from "@/lib/stores";
import type { VoiceIntent } from "@/lib/voiceIntent";
import type { DishSaved } from "@/components/DishSheet";

const DishSheet = dynamic(() => import("@/components/DishSheet"), { ssr: false });
const OrderSheet = dynamic(() => import("@/components/OrderSheet"), { ssr: false });
const Guide = dynamic(() => import("@/components/Guide"), { ssr: false, loading: () => <div className="sheet-backdrop"><div className="sheet full"><div className="skeleton" /><div className="skeleton" /></div></div> });
const Planner = dynamic(() => import("@/components/Planner"), { ssr: false, loading: () => <div className="sheet-backdrop"><div className="sheet full"><div className="skeleton" /><div className="skeleton" /></div></div> });
const SweetsSheet = dynamic(() => import("@/components/SweetsSheet"), { ssr: false });
const DietHold = dynamic(() => import("@/components/DietHold").then((m) => m.DietHold), { ssr: false });
const KuchBhi = dynamic(() => import("@/components/KuchBhi"), { ssr: false, loading: () => <div className="sheet-backdrop"><div className="sheet full"><div className="skeleton" style={{ height: 360 }} /></div></div> });

type Overlay =
  | { kind: "none" }
  | { kind: "dish"; id: string; prep?: Prep | null; back?: "guide" }
  | { kind: "guide"; text?: string }
  | { kind: "order" }
  | { kind: "planner"; text: string; course?: RoundCourse; voice?: VoiceIntent; voiceMs?: number }
  | { kind: "kuchbhi" }
  | { kind: "sweets"; dishIds?: string[] };

export default function TablePage() {
  const [overlay, setOverlay] = useState<Overlay>({ kind: "none" });
  const close = useCallback(() => setOverlay({ kind: "none" }), []);
  // What the guide was opened with, kept while a dish sheet sits over it.
  const [guideText, setGuideText] = useState<string | undefined>(undefined);
  const [dishSaved, setDishSaved] = useState<DishSaved | null>(null);
  useEffect(() => {
    if (overlay.kind === "guide" && overlay.text !== undefined) setGuideText(overlay.text);
    if (overlay.kind !== "guide" && overlay.kind !== "dish") setDishSaved(null);
  }, [overlay]);
  const openDish = useCallback((d: Dish, prep?: Prep | null) => setOverlay({ kind: "dish", id: d.id, prep }), []);
  const lang = useLang();
  const t = useStrings();
  // Sheets belong to one meal: a new table, here or in another tab, starts them fresh.
  const meal = useTable().session;
  useEffect(() => planStore.set({}), [meal]);
  /** Dishes asked for by name, a change to the list waiting for Add, or "already ordered": one editable list. */
  const routeText = useCallback((text = "") => {
    const tb = getTable();
    const pending = Boolean(tb.proposal && tb.proposal.meal === tb.session);
    setOverlay(text && asksForItems(text, pending) ? { kind: "planner", text } : { kind: "guide", text });
  }, []);

  useEffect(() => {
    hydrateTable(RESTAURANT.defaultTable);
    // An edit from another tab that won, a change made for an earlier meal, or a save the phone refused.
    return onNotice((n) => showToast(n.text));
  }, []);
  // Keep the page from scrolling behind an open sheet, and keep the scroll position when it closes.
  useEffect(() => {
    if (overlay.kind === "none") return;
    const y = window.scrollY;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = "";
      window.scrollTo(0, y);
    };
  }, [overlay.kind]);

  return (
    <main className="app">
      <header className="masthead">
        <div className="wordmark">
          {RESTAURANT.name}
          <small>{RESTAURANT.tagline}</small>
        </div>
        <div className="masthead-side">
          <span className="table-chip">{t.table(RESTAURANT.defaultTable)}</span>
        </div>
      </header>
      <HelpBand
        onType={routeText}
        onVoice={(voice, voiceMs) => setOverlay({ kind: "planner", text: voice.transcript, voice, voiceMs })}
        onKuchBhi={() => setOverlay({ kind: "kuchbhi" })}
        onSweets={() => setOverlay({ kind: "sweets" })}
        onOrder={() => setOverlay({ kind: "order" })}
        onMains={() => setOverlay({ kind: "planner", text: "", course: "mains" })}
      />
      <MenuList onOpen={openDish} onSweets={() => setOverlay({ kind: "sweets" })} />
      <OrderBar onOpen={() => setOverlay({ kind: "order" })} />

      {/* The guide stays mounted under a dish sheet opened from it, so its view and anything saved survive. */}
      {(overlay.kind === "guide" || (overlay.kind === "dish" && overlay.back === "guide")) && (
        <Guide
          key={meal}
          initialText={overlay.kind === "guide" ? overlay.text : guideText}
          covered={overlay.kind === "dish"}
          saved={dishSaved}
          onClose={close}
          onOpenDish={(id, prep) => setOverlay({ kind: "dish", id, prep, back: "guide" })}
          onPlan={(text) => setOverlay({ kind: "planner", text })}
          onSweets={(dishIds) => setOverlay({ kind: "sweets", dishIds })}
          onViewOrder={() => setOverlay({ kind: "order" })}
        />
      )}
      {overlay.kind === "dish" && (
        <DishSheet
          dishId={overlay.id}
          prep={overlay.prep}
          onClose={overlay.back ? () => setOverlay({ kind: "guide", text: guideText }) : close}
          onSaved={overlay.back ? setDishSaved : undefined}
        />
      )}
      {overlay.kind === "order" && <OrderSheet onClose={close} onPlanMains={() => setOverlay({ kind: "planner", text: "", course: "mains" })} />}
      {overlay.kind === "planner" && (
        <Planner
          key={meal}
          initialText={overlay.text}
          course={overlay.course}
          voice={overlay.voice}
          voiceMs={overlay.voiceMs}
          onClose={close}
          onKuchBhi={() => setOverlay({ kind: "kuchbhi" })}
          onReviewOrder={() => setOverlay({ kind: "order" })}
          onDesserts={() => setOverlay({ kind: "sweets" })}
        />
      )}
      {overlay.kind === "sweets" && <SweetsSheet dishIds={overlay.dishIds} onClose={close} />}
      <DietHold />
      {overlay.kind === "kuchbhi" && <KuchBhi onClose={close} onPlan={() => setOverlay({ kind: "planner", text: "" })} />}
    </main>
  );
}
