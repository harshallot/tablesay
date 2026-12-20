"use client";
// The first scan: masthead, help band, the text menu and the order bar. No model, voice, photos or
// fonts are waited on; the planner, the deck and the sheets load only when someone opens them.
import dynamic from "next/dynamic";
import { useCallback, useEffect, useState } from "react";
import { HelpBand } from "@/components/HelpBand";
import { MenuList } from "@/components/MenuList";
import { OrderBar } from "@/components/OrderBar";
import { TableMenu } from "@/components/TableMenu";
import { RESTAURANT, type Dish } from "@/data/menu";
import type { RoundCourse } from "@/lib/candidates";
import { useLang, useStrings } from "@/lib/useLang";
import { getTable, hydrateTable, onNotice, useTable, type Prep } from "@/lib/table";
import { showToast } from "@/lib/toast";
import { asksForItems } from "@/lib/orderText";
import { readAsk, routeFor } from "@/lib/ask/decide";
import { isItemsOnly, isMixed, readRequest } from "@/lib/request";
import { watchHostOverlay } from "@/lib/hostOverlay";
import { buildIndex, EMPTY_GUIDE, normalize } from "@/lib/guide/state";
import { DISH_BY_ID, MENU } from "@/data/menu";
import { planStore } from "@/lib/stores";
import type { VoiceIntent } from "@/lib/voiceIntent";
import type { DishSaved } from "@/components/DishSheet";

const GUIDE_INDEX = buildIndex(MENU);
const DishSheet = dynamic(() => import("@/components/DishSheet"), { ssr: false });
const OrderSheet = dynamic(() => import("@/components/OrderSheet"), { ssr: false });
const Guide = dynamic(() => import("@/components/Guide"), { ssr: false, loading: () => <div className="sheet-backdrop"><div className="sheet full"><div className="skeleton" /><div className="skeleton" /></div></div> });
const Planner = dynamic(() => import("@/components/Planner"), { ssr: false, loading: () => <div className="sheet-backdrop"><div className="sheet full"><div className="skeleton" /><div className="skeleton" /></div></div> });
const AskSheet = dynamic(() => import("@/components/AskSheet"), { ssr: false, loading: () => <div className="sheet-backdrop"><div className="sheet full"><div className="skeleton" /><div className="skeleton" /></div></div> });
const SweetsSheet = dynamic(() => import("@/components/SweetsSheet"), { ssr: false });
const DietHold = dynamic(() => import("@/components/DietHold").then((m) => m.DietHold), { ssr: false });
const ProposalSheet = dynamic(() => import("@/components/ProposalSheet"), { ssr: false, loading: () => <div className="sheet-backdrop"><div className="sheet full"><div className="skeleton" /><div className="skeleton" /></div></div> });
const SurpriseMe = dynamic(() => import("@/components/SurpriseMe"), { ssr: false, loading: () => <div className="sheet-backdrop"><div className="sheet full"><div className="skeleton" style={{ height: 360 }} /></div></div> });

type Overlay =
  | { kind: "none" }
  | { kind: "dish"; id: string; prep?: Prep | null; back?: "guide" | "ask" | "proposal" }
  | { kind: "guide"; text?: string }
  | { kind: "order"; server?: boolean }
  | { kind: "ask"; text: string }
  | { kind: "planner"; text: string; course?: RoundCourse; voice?: VoiceIntent; voiceMs?: number }
  | { kind: "surprise" }
  | { kind: "proposal"; text: string }
  | { kind: "sweets"; dishIds?: string[] };

export default function TablePage() {
  const [overlay, setOverlay] = useState<Overlay>({ kind: "none" });
  const close = useCallback(() => setOverlay({ kind: "none" }), []);
  // What the guide was opened with, kept while a dish sheet sits over it.
  const [guideText, setGuideText] = useState<string | undefined>(undefined);
  const [askText, setAskText] = useState("");
  const [proposalText, setProposalText] = useState("");
  const [dishSaved, setDishSaved] = useState<DishSaved | null>(null);
  useEffect(() => {
    if (overlay.kind === "guide" && overlay.text !== undefined) setGuideText(overlay.text);
    if (overlay.kind === "ask") setAskText(overlay.text);
    if (overlay.kind === "proposal") setProposalText(overlay.text);
    if (overlay.kind !== "guide" && overlay.kind !== "dish") setDishSaved(null);
  }, [overlay]);
  const openDish = useCallback((d: Dish, prep?: Prep | null) => setOverlay({ kind: "dish", id: d.id, prep }), []);
  const lang = useLang();
  const t = useStrings();
  // Sheets belong to one meal: a new table, here or in another tab, starts them fresh.
  const meal = useTable().session;
  useEffect(() => planStore.set({}), [meal]);
  /**
   * One router for typing, voice and the home examples. Dishes named with a request for ideas, dishes named on
   * their own, a craving, or a protein request get one proposal with both parts; a group asking for a plan goes
   * to the planner; questions, service and allergies get the decision sheet.
   */
  const routeText = useCallback((text = "", voice?: VoiceIntent, voiceMs?: number) => {
    const tb = getTable();
    const pending = Boolean(tb.proposal && tb.proposal.meal === tb.session);
    if (!text) return setOverlay({ kind: "planner", text: "" });
    const req = readRequest(text, tb.party);
    const placed = /\b(ordered|already|pehle se|le liya|mangwa liya)\b/i.test(text);
    const proteinAsk = req.protein && !req.noProtein && req.protein.kind !== "fact";
    if (!pending && !placed && !req.read.more && !req.read.service && !req.read.allergyAsk && !req.read.fact && !req.read.choosing) {
      if (isMixed(req) || isItemsOnly(req) || proteinAsk || (req.advice && !req.items.length && req.read.craving.length > 0 && !req.read.budget)) {
        return setOverlay({ kind: "proposal", text });
      }
    }
    if (voice && asksForItems(text, pending)) return setOverlay({ kind: "planner", text, voice, voiceMs });
    // Dishes asked for by name, a change to the list waiting for Add, or a group asking for a plan: the planner.
    if (asksForItems(text, pending)) return setOverlay({ kind: "planner", text });
    const read = readAsk(text, tb.party);
    // "One more": the last dish added, as a proposal they confirm. Never added by the words alone.
    if (read.more && !read.dishes.length) {
      const last = tb.rounds.at(-1);
      if (last && last.adds.length === 1) return setOverlay({ kind: "planner", text: `one ${DISH_BY_ID[last.adds[0].dishId]?.name ?? ""}` });
    }
    if (routeFor(read) === "planner") return setOverlay({ kind: "planner", text, voice, voiceMs });
    // A visitor's first-taste question or "what is this dish": the guide's richer dish views.
    const g = normalize(text, EMPTY_GUIDE, GUIDE_INDEX);
    if (g.unsupported || g.goal === "tasting" || (g.goal === "identify" && read.dishes.length === 1 && !read.fact && !read.choosing)) return setOverlay({ kind: "guide", text });
    setOverlay({ kind: "ask", text });
  }, []);

  // Keep fixed actions above any hosting badge or toolbar that covers the bottom of the screen.
  useEffect(() => {
    const app = document.querySelector("main.app") as HTMLElement | null;
    return app ? watchHostOverlay(app) : undefined;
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
          <TableMenu label={t.table(RESTAURANT.defaultTable)} />
        </div>
      </header>
      <HelpBand
        onType={routeText}
        onVoice={(voice, voiceMs) => routeText(voice.transcript, voice, voiceMs)}
        onSurprise={() => setOverlay({ kind: "surprise" })}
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
      {(overlay.kind === "ask" || (overlay.kind === "dish" && overlay.back === "ask")) && (
        <AskSheet
          key={meal}
          text={overlay.kind === "ask" ? overlay.text : askText}
          onClose={close}
          onOpenDish={(id) => setOverlay({ kind: "dish", id, back: "ask" })}
          onPlanner={(text, course) => setOverlay({ kind: "planner", text, course })}
          onServer={() => setOverlay({ kind: "order", server: true })}
          onOrder={() => setOverlay({ kind: "order" })}
          onBrowse={() => {
            close();
            setTimeout(() => document.getElementById("menu")?.scrollIntoView({ block: "start" }), 50);
          }}
        />
      )}
      {(overlay.kind === "proposal" || (overlay.kind === "dish" && overlay.back === "proposal")) && (
        <ProposalSheet
          key={`${meal}-${overlay.kind === "proposal" ? overlay.text : proposalText}`}
          text={overlay.kind === "proposal" ? overlay.text : proposalText}
          onClose={close}
          onReview={() => setOverlay({ kind: "order" })}
          onMains={() => setOverlay({ kind: "planner", text: "", course: "mains" })}
          onMenu={() => { close(); setTimeout(() => document.getElementById("menu")?.scrollIntoView({ block: "start" }), 50); }}
          onDish={(id) => setOverlay({ kind: "dish", id, back: "proposal" })}
        />
      )}
      {overlay.kind === "dish" && (
        <DishSheet
          dishId={overlay.id}
          prep={overlay.prep}
          onClose={overlay.back === "guide" ? () => setOverlay({ kind: "guide", text: guideText }) : overlay.back === "ask" ? () => setOverlay({ kind: "ask", text: askText }) : overlay.back === "proposal" ? () => setOverlay({ kind: "proposal", text: proposalText }) : close}
          onSaved={overlay.back === "guide" ? setDishSaved : undefined}
        />
      )}
      {overlay.kind === "order" && <OrderSheet startOnServer={overlay.server} onClose={close} onPlanMains={() => setOverlay({ kind: "planner", text: "", course: "mains" })} />}
      {overlay.kind === "planner" && (
        <Planner
          key={meal}
          initialText={overlay.text}
          course={overlay.course}
          voice={overlay.voice}
          voiceMs={overlay.voiceMs}
          onClose={close}
          onSurprise={() => setOverlay({ kind: "surprise" })}
          onReviewOrder={() => setOverlay({ kind: "order" })}
          onDesserts={() => setOverlay({ kind: "sweets" })}
        />
      )}
      {overlay.kind === "sweets" && <SweetsSheet dishIds={overlay.dishIds} onClose={close} />}
      <DietHold />
      {overlay.kind === "surprise" && <SurpriseMe onClose={close} onPlan={() => setOverlay({ kind: "planner", text: "" })} />}
    </main>
  );
}
