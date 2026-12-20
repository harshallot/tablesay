"use client";
// Runs the evaluation cases one at a time, spaced out, and prints one JSON line per reply. Query string:
// ?run=1&mode=typed|voice&group=quantity&from=0&to=40&gap=4000
import { useEffect, useRef, useState } from "react";
import { CASES, type EvalCase } from "../../../lib/meal/turn/eval/corpus";
import { MENU_VERSION, REGISTRY_VERSION } from "../../../lib/meal/fresh";
import { minifyReply } from "../../../lib/meal/turn/eval/record";

type Line = { k: string; m: "typed" | "voice"; h: number; ms: number | null; r: unknown; e?: string; tries?: number };

const loadAudio = (group: string): Promise<Record<string, string>> =>
  group === "quantity"
    ? import("../../../lib/meal/turn/eval/audio/quantity.json").then((m) => m.default as Record<string, string>)
    : group === "six"
      ? import("../../../lib/meal/turn/eval/audio/six.json").then((m) => m.default as Record<string, string>)
      : import("../../../lib/meal/turn/eval/audio/canvas.json").then((m) => m.default as Record<string, string>);

function envelope(c: EvalCase, seq: number, input: unknown) {
  return { contractVersion: 1, eventId: `eval_${crypto.randomUUID()}`, mealId: "meal_eval", baseRev: 0, seq, menuVersion: MENU_VERSION, registryVersion: REGISTRY_VERSION, locale: "en", input, context: c.context() };
}

let schemaHeader: Record<string, string> = {};

async function runOne(c: EvalCase, mode: "typed" | "voice", seq: number): Promise<Line> {
  const t0 = performance.now();
  try {
    let res: Response;
    if (mode === "typed") {
      res = await fetch("/api/v4/turn", { method: "POST", headers: { "content-type": "application/json", ...schemaHeader }, body: JSON.stringify(envelope(c, seq, { text: c.text })) });
    } else {
      const clips = await loadAudio(c.group);
      const b64 = clips[c.key];
      if (!b64) return { k: c.key, m: mode, h: 0, ms: null, r: null, e: "no_clip" };
      const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
      const form = new FormData();
      form.set("envelope", JSON.stringify(envelope(c, seq, { audio: true })));
      form.set("audio", new Blob([bytes], { type: "audio/wav" }), "clip.wav");
      res = await fetch("/api/v4/turn", { method: "POST", body: form, headers: schemaHeader });
    }
    const body = await res.json().catch(() => null);
    const wall = Math.round(performance.now() - t0);
    return { k: c.key, m: mode, h: res.status, ms: body?.provenance?.a?.ms ?? wall, r: body?.stageA ? minifyReply(body.stageA, mode === "typed" ? c.text : null) : null, ...(body?.error || body?.reason ? { e: body.error ?? body.reason } : {}), ...(body?.status && !body?.stageA ? { e: `${body.status}${body.reason ? `:${body.reason}` : ""}${body.detail ? ` ${body.detail}` : ""}` } : {}) };
  } catch (e) {
    return { k: c.key, m: mode, h: 0, ms: null, r: null, e: String((e as Error).message).slice(0, 80) };
  }
}

export default function EvalRunner() {
  const [lines, setLines] = useState<Line[]>([]);
  const [state, setState] = useState("idle");
  const started = useRef(false);

  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    if (p.get("run") !== "1" || started.current) return;
    started.current = true;
    const mode = p.get("mode") === "voice" ? "voice" : "typed";
    if (p.get("schema")) schemaHeader = { ...schemaHeader, "x-eval-schema": p.get("schema")! };
    if (p.get("effort")) schemaHeader = { ...schemaHeader, "x-eval-effort": p.get("effort")! };
    const group = p.get("group");
    const keys = p.get("keys")?.split(",");
    const list = CASES.filter((c) => (mode === "voice" ? c.voice : c.typed !== false) && (!group || c.group === group) && (!keys || keys.includes(c.key)));
    const from = Number(p.get("from") ?? 0);
    const to = Number(p.get("to") ?? list.length);
    const gap = Math.max(1000, Number(p.get("gap") ?? 4000));
    const todo = list.slice(from, to);
    (async () => {
      for (let i = 0; i < todo.length; i++) {
        setState(`running ${i + 1}/${todo.length}`);
        // A provider that's busy (503), rate-limited or slow is retried twice; the recording is the reply itself.
        let line = await runOne(todo[i], mode, i);
        for (let t = 1; t <= 2 && !line.r && /provider 5\d\d|quota|timeout|provider 429/.test(line.e ?? ""); t++) {
          await new Promise((r) => setTimeout(r, 6000));
          line = { ...(await runOne(todo[i], mode, i)), tries: t + 1 };
        }
        setLines((x) => [...x, line]);
        if (i < todo.length - 1) await new Promise((r) => setTimeout(r, gap));
      }
      setState(`done ${todo.length}/${todo.length}`);
    })();
  }, []);

  return (
    <main style={{ padding: 16, fontFamily: "monospace", fontSize: 12 }}>
      <h1 style={{ fontSize: 16 }}>Stage A evaluation</h1>
      <p id="state">{state}</p>
      <pre id="out" style={{ whiteSpace: "pre-wrap", wordBreak: "break-all" }}>
        {lines.map((l) => JSON.stringify(l)).join("\n")}
      </pre>
    </main>
  );
}
