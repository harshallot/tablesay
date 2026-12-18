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
import { hydrateTable, type Prep } from "@/lib/table";
import type { VoiceIntent } from "@/lib/voiceIntent";

const DishSheet = dynamic(() => import("@/components/DishSheet"), { ssr: false });
const OrderSheet = dynamic(() => import("@/components/OrderSheet"), { ssr: false });
const Guide = dynamic(() => import("@/components/Guide"), { ssr: false, loading: () => <div className="sheet-backdrop"><div className="sheet full"><div className="skeleton" /><div className="skeleton" /></div></div> });
const Planner = dynamic(() => import("@/components/Planner"), { ssr: false, loading: () => <div className="sheet-backdrop"><div className="sheet full"><div className="skeleton" /><div className="skeleton" /></div></div> });
const SweetsSheet = dynamic(() => import("@/components/SweetsSheet"), { ssr: false });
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
  const openDish = useCallback((d: Dish, prep?: Prep | null) => setOverlay({ kind: "dish", id: d.id, prep }), []);
  const lang = useLang();
  const t = useStrings();

  useEffect(() => {
    hydrateTable(RESTAURANT.defaultTable);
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
        onType={(text) => setOverlay({ kind: "guide", text })}
        onVoice={(voice, voiceMs) => setOverlay({ kind: "planner", text: voice.transcript, voice, voiceMs })}
        onKuchBhi={() => setOverlay({ kind: "kuchbhi" })}
        onSweets={() => setOverlay({ kind: "sweets" })}
        onOrder={() => setOverlay({ kind: "order" })}
      />
      <MenuList onOpen={openDish} onSweets={() => setOverlay({ kind: "sweets" })} />
      <OrderBar onOpen={() => setOverlay({ kind: "order" })} />

      {overlay.kind === "dish" && <DishSheet dishId={overlay.id} prep={overlay.prep} onClose={overlay.back ? () => setOverlay({ kind: overlay.back! }) : close} />}
      {overlay.kind === "guide" && (
        <Guide
          initialText={overlay.text}
          onClose={close}
          onOpenDish={(id, prep) => setOverlay({ kind: "dish", id, prep, back: "guide" })}
          onPlan={(text) => setOverlay({ kind: "planner", text })}
          onSweets={(dishIds) => setOverlay({ kind: "sweets", dishIds })}
        />
      )}
      {overlay.kind === "order" && <OrderSheet onClose={close} onPlanMains={() => setOverlay({ kind: "planner", text: "", course: "mains" })} />}
      {overlay.kind === "planner" && <Planner initialText={overlay.text} course={overlay.course} voice={overlay.voice} voiceMs={overlay.voiceMs} onClose={close} onKuchBhi={() => setOverlay({ kind: "kuchbhi" })} />}
      {overlay.kind === "sweets" && <SweetsSheet dishIds={overlay.dishIds} onClose={close} />}
      {overlay.kind === "kuchbhi" && <KuchBhi onClose={close} onPlan={() => setOverlay({ kind: "planner", text: "" })} />}
    </main>
  );
}
