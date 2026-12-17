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
import { hydrateTable } from "@/lib/table";
import type { VoiceIntent } from "@/lib/voiceIntent";

const DishSheet = dynamic(() => import("@/components/DishSheet"), { ssr: false });
const OrderSheet = dynamic(() => import("@/components/OrderSheet"), { ssr: false });
const Planner = dynamic(() => import("@/components/Planner"), { ssr: false, loading: () => <div className="sheet-backdrop"><div className="sheet full"><div className="skeleton" /><div className="skeleton" /></div></div> });
const KuchBhi = dynamic(() => import("@/components/KuchBhi"), { ssr: false, loading: () => <div className="sheet-backdrop"><div className="sheet full"><div className="skeleton" style={{ height: 360 }} /></div></div> });

type Overlay =
  | { kind: "none" }
  | { kind: "dish"; id: string }
  | { kind: "order" }
  | { kind: "planner"; text: string; course?: RoundCourse; voice?: VoiceIntent; voiceMs?: number }
  | { kind: "kuchbhi" };

export default function TablePage() {
  const [overlay, setOverlay] = useState<Overlay>({ kind: "none" });
  const close = useCallback(() => setOverlay({ kind: "none" }), []);
  const openDish = useCallback((d: Dish) => setOverlay({ kind: "dish", id: d.id }), []);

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
        <span className="table-chip" aria-label={`Table ${RESTAURANT.defaultTable}`}>Table {RESTAURANT.defaultTable}</span>
      </header>
      <HelpBand
        onType={() => setOverlay({ kind: "planner", text: "" })}
        onVoice={(voice, voiceMs) => setOverlay({ kind: "planner", text: voice.transcript, voice, voiceMs })}
        onKuchBhi={() => setOverlay({ kind: "kuchbhi" })}
      />
      <MenuList onOpen={openDish} />
      <OrderBar onOpen={() => setOverlay({ kind: "order" })} />

      {overlay.kind === "dish" && <DishSheet dishId={overlay.id} onClose={close} />}
      {overlay.kind === "order" && <OrderSheet onClose={close} onPlanMains={() => setOverlay({ kind: "planner", text: "", course: "mains" })} />}
      {overlay.kind === "planner" && <Planner initialText={overlay.text} course={overlay.course} voice={overlay.voice} voiceMs={overlay.voiceMs} onClose={close} onKuchBhi={() => setOverlay({ kind: "kuchbhi" })} />}
      {overlay.kind === "kuchbhi" && <KuchBhi onClose={close} onPlan={() => setOverlay({ kind: "planner", text: "" })} />}
    </main>
  );
}
