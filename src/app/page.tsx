"use client";
import { Renderer } from "@openuidev/react-lang";
import { useCallback, useEffect, useRef, useState } from "react";
import { Browse } from "@/components/Browse";
import { Tray, type TrayLine } from "@/components/Tray";
import { DISH_BY_ID, RESTAURANT, type Allergen } from "@/data/menu";
import { tableLibrary } from "@/lib/library";
import { localPlan } from "@/lib/localPlanner";
import { EMPTY_PARTY, headcount, parseNote, type Party } from "@/lib/party";
import { PartyContext, TrayContext, planStore, planTotal } from "@/lib/stores";

type Tab = "plan" | "menu" | "usual";
const GROUPS: [keyof Pick<Party, "nonveg" | "veg" | "jain" | "vegan" | "kids">, string, string][] = [
  ["nonveg", "Non-veg", "Eats anything"],
  ["veg", "Veg", "No meat or egg"],
  ["jain", "Jain", "No onion, garlic, roots"],
  ["vegan", "Vegan", "No dairy"],
  ["kids", "Kids", "Counted above too"],
];
const BUDGETS: [number | null, string][] = [[null, "No limit"], [1500, "₹1,500"], [3000, "₹3,000"], [5000, "₹5,000"], [8000, "₹8,000"]];
const AVOID: [Allergen, string][] = [["nuts", "Nuts"], ["dairy", "Dairy"], ["gluten", "Gluten"], ["shellfish", "Shellfish"], ["egg", "Egg"], ["sesame", "Sesame"]];
const USUAL_KEY = "kesar-lantern-usual";

// Minimal typing for the browser's speech recognition, used only while the button is held.
type Recognition = { lang: string; interimResults: boolean; onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null; onend: (() => void) | null; start: () => void; stop: () => void };

export default function TablePage() {
  const [tab, setTab] = useState<Tab>("plan");
  const [party, setParty] = useState<Party>(EMPTY_PARTY);
  const [note, setNote] = useState("");
  const [planFor, setPlanFor] = useState<Party | null>(null);
  const [response, setResponse] = useState<string | null>(null);
  const [streaming, setStreaming] = useState(false);
  const [followUps, setFollowUps] = useState<string[]>([]);
  const [planNo, setPlanNo] = useState(0);
  const [planner, setPlanner] = useState<string>("");
  const [ask, setAsk] = useState("");
  const [tray, setTray] = useState<TrayLine[]>([]);
  const [usual, setUsual] = useState<TrayLine[] | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const [canSpeak, setCanSpeak] = useState(false);
  const recRef = useRef<Recognition | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const planRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(USUAL_KEY);
      if (saved) setUsual(JSON.parse(saved));
    } catch {}
    setCanSpeak(typeof window !== "undefined" && ("SpeechRecognition" in window || "webkitSpeechRecognition" in window));
  }, []);

  const say = (text: string) => {
    setToast(text);
    setTimeout(() => setToast(null), 2600);
  };

  const addToTray = useCallback((items: { dishId: string; qty: number }[]) => {
    setTray((cur) => {
      const next = [...cur];
      for (const it of items) {
        if (!DISH_BY_ID[it.dishId] || it.qty <= 0) continue;
        const found = next.find((l) => l.dishId === it.dishId);
        if (found) found.qty += it.qty;
        else next.push({ dishId: it.dishId, qty: it.qty });
      }
      return next.map((l) => ({ ...l }));
    });
    say("Added to your order");
  }, []);

  const runPlan = useCallback(async (forParty: Party, asks: string[]) => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const previousPlan = asks.length ? response ?? "" : "";
    const currentTotal = asks.length ? planTotal(planStore.get()) : undefined;
    setPlanFor(forParty);
    setFollowUps(asks);
    setStreaming(true);
    setResponse("");
    setPlanNo((n) => n + 1);
    setTimeout(() => planRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
    try {
      const res = await fetch("/api/plan", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ party: forParty, followUps: asks, previousPlan, currentTotal }),
        signal: ctrl.signal,
      }).catch((e) => {
        if ((e as Error).name === "AbortError") throw e;
        return null;
      });
      if (!res || !res.ok || !res.body) {
        // No server to ask (a static preview, or the planner is down): plan on this device.
        setPlanner("built-in");
        setResponse(localPlan(forParty, asks, currentTotal));
        return;
      }
      setPlanner(res.headers.get("x-planner") ?? "");
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let text = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        text += dec.decode(value, { stream: true });
        setResponse(text);
      }
    } catch (e) {
      if ((e as Error).name !== "AbortError") say("Couldn't reach the kitchen's planner. Try again.");
    } finally {
      if (abortRef.current === ctrl) setStreaming(false);
    }
  }, [response]);

  const plan = () => {
    const p = note.trim() ? parseNote(note, party) : party;
    if (headcount(p) === 0) return say("Add at least one person first");
    setParty(p);
    runPlan(p, []);
  };

  const refine = (text: string) => {
    if (!planFor || !text.trim()) return;
    runPlan(planFor, [...followUps, text.trim()].slice(-5));
    setAsk("");
  };

  const holdStart = () => {
    const W = window as unknown as Record<string, new () => Recognition>;
    const Ctor = W.SpeechRecognition || W.webkitSpeechRecognition;
    if (!Ctor) return;
    const rec = new Ctor();
    rec.lang = "en-IN";
    rec.interimResults = true;
    rec.onresult = (e) => setNote(Array.from(e.results).map((r) => r[0].transcript).join(" "));
    rec.onend = () => setListening(false);
    recRef.current = rec;
    setListening(true);
    rec.start();
  };
  const holdEnd = () => recRef.current?.stop();

  const set = <K extends keyof Party>(k: K, v: Party[K]) => setParty((p) => ({ ...p, [k]: v }));
  const people = headcount(planFor ?? party);

  return (
    <PartyContext.Provider value={planFor ?? party}>
      <TrayContext.Provider value={{ add: addToTray }}>
        <main className="app">
          <header className="top">
            <div>
              <div className="brand">{RESTAURANT.name}</div>
              <div className="muted">{RESTAURANT.tagline} · {RESTAURANT.city}</div>
            </div>
            <div className="top-right">
              <span className="pill">{RESTAURANT.table}</span>
              <button className="ghost small" onClick={() => say("A server is on the way to your table")}>Call waiter</button>
            </div>
          </header>

          <nav className="tabs" role="tablist">
            <button role="tab" aria-selected={tab === "plan"} className={tab === "plan" ? "on" : ""} onClick={() => setTab("plan")}>Plan for the table</button>
            <button role="tab" aria-selected={tab === "menu"} className={tab === "menu" ? "on" : ""} onClick={() => setTab("menu")}>Menu</button>
            {usual && <button role="tab" aria-selected={tab === "usual"} className={tab === "usual" ? "on" : ""} onClick={() => setTab("usual")}>Our usual</button>}
          </nav>

          {tab === "plan" && (
            <>
              <section className="card ask">
                <h1>Who&apos;s eating today?</h1>
                <div className="counters">
                  {GROUPS.map(([k, label, hint]) => (
                    <div key={k} className="counter">
                      <div><div className="counter-label">{label}</div><div className="muted small">{hint}</div></div>
                      <div className="stepper">
                        <button onClick={() => set(k, Math.max(0, party[k] - 1))} aria-label={`One less ${label}`}>−</button>
                        <span aria-live="polite">{party[k]}</span>
                        <button onClick={() => set(k, party[k] + 1)} aria-label={`One more ${label}`}>+</button>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="field-label">Budget for the table</div>
                <div className="chips">{BUDGETS.map(([b, label]) => <button key={label} className={`chip ${party.budget === b ? "on" : ""}`} aria-pressed={party.budget === b} onClick={() => set("budget", b)}>{label}</button>)}</div>

                <div className="field-label">Spice</div>
                <div className="chips">{(["mild", "medium", "hot"] as const).map((s) => <button key={s} className={`chip ${party.spice === s ? "on" : ""}`} aria-pressed={party.spice === s} onClick={() => set("spice", s)}>{s[0].toUpperCase() + s.slice(1)}</button>)}</div>

                <div className="field-label">Anyone avoiding</div>
                <div className="chips">{AVOID.map(([a, label]) => {
                  const on = party.avoid.includes(a);
                  return <button key={a} className={`chip ${on ? "on" : ""}`} aria-pressed={on} onClick={() => set("avoid", on ? party.avoid.filter((x) => x !== a) : [...party.avoid, a])}>{label}</button>;
                })}</div>

                <div className="field-label">Or just tell us</div>
                <div className="type-row">
                  <input value={note} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => e.key === "Enter" && plan()} placeholder="6 of us, ₹3,000, two Jain, one kid" aria-label="Tell us about your table" />
                  {canSpeak && (
                    <button className={`mic ${listening ? "live" : ""}`} onPointerDown={holdStart} onPointerUp={holdEnd} onPointerLeave={holdEnd} aria-label="Hold to speak">
                      {listening ? "Listening" : "Hold to speak"}
                    </button>
                  )}
                </div>

                <button className="primary wide" onClick={plan} disabled={streaming}>{streaming ? "Planning…" : planFor ? "Plan again" : "Plan our meal"}</button>
              </section>

              <div ref={planRef} className="plan-area">
                {response !== null && (
                  <>
                    {followUps.length > 0 && <div className="asked">You asked: {followUps.join(" → ")}</div>}
                    {streaming && !response && <div className="card loading">Putting your table&apos;s meal together…</div>}
                    <Renderer
                      key={planNo}
                      response={response}
                      library={tableLibrary}
                      isStreaming={streaming}
                      onAction={(ev) => {
                        if (ev.type === "continue_conversation") refine(ev.humanFriendlyMessage);
                      }}
                    />
                    {!streaming && response && (
                      <div className="type-row change">
                        <input value={ask} onChange={(e) => setAsk(e.target.value)} onKeyDown={(e) => e.key === "Enter" && refine(ask)} placeholder="Change something, like “no prawns”" aria-label="Change the plan" />
                        <button className="ghost" onClick={() => refine(ask)} disabled={!ask.trim()}>Change</button>
                      </div>
                    )}
                    {planner && !streaming && <div className="muted small center">{planner === "built-in" ? "Planned on this device, no AI used" : "Planned with AI from today's menu"}</div>}
                  </>
                )}
              </div>
            </>
          )}

          {tab === "menu" && <Browse party={party} onAdd={(d) => addToTray([{ dishId: d.id, qty: 1 }])} />}

          {tab === "usual" && usual && (
            <section className="card">
              <h2>Your usual</h2>
              <ul className="usual">{usual.map((l) => <li key={l.dishId}>{l.qty} × {DISH_BY_ID[l.dishId]?.name}</li>)}</ul>
              <button className="primary wide" onClick={() => addToTray(usual)}>Order our usual</button>
            </section>
          )}

          <footer className="allergy-foot">Dish tags are a guide, not a promise. Please tell your server about any allergy before you order.</footer>
        </main>

        <Tray
          lines={tray}
          people={people}
          onChange={(id, qty) => setTray((cur) => cur.flatMap((l) => (l.dishId === id ? (qty > 0 ? [{ ...l, qty }] : []) : [l])))}
          onClear={() => setTray([])}
          onSaveUsual={() => {
            localStorage.setItem(USUAL_KEY, JSON.stringify(tray));
            setUsual(tray);
          }}
        />
        {toast && <div className="toast" role="status">{toast}</div>}
      </TrayContext.Provider>
    </PartyContext.Provider>
  );
}
