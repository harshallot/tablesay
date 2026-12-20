"use client";
// Runs the evaluation cases one at a time, spaced out, and prints one JSON line per reply. Query string:
// ?run=1&mode=typed|voice&group=quantity&from=0&to=40&gap=4000
import { useEffect, useRef, useState } from "react";
import type { StepRecord } from "../../../lib/meal/turn/eval/arms";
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

let STORE = "tablesay-eval:lines";
const saved = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(STORE) ?? "[]");
  } catch {
    return [];
  }
};

/**
 * Phase 4: runs the scripted sessions as one arm through the real dispatcher and saves one JSON line per session.
 * ?arms=1&arm=a+b|a+composer|single&mode=typed|voice&from=0&to=40&keys=six,s1&gap=1500
 */
async function runArms(p: URLSearchParams, setState: (s: string) => void, setLines: (f: (x: Line[]) => Line[]) => void, setMetrics: (s: string) => void) {
  const { SESSIONS } = await import("../../../lib/meal/turn/eval/sessions");
  const steps: StepRecord[] = [];
  const { runSession, stageBMetrics } = await import("../../../lib/meal/turn/eval/arms");
  const { hydrateMeal } = await import("../../../lib/meal/store");
  hydrateMeal("eval");
  const arm = (["a+b", "a+composer", "single"].includes(p.get("arm") ?? "") ? p.get("arm") : "a+b") as "a+b" | "a+composer" | "single";
  const mode = p.get("mode") === "voice" ? "voice" : "typed";
  const keys = p.get("keys")?.split(",");
  const list = SESSIONS.filter((s) => (mode === "typed" || s.voice) && (!keys || keys.includes(s.key)));
  const todo = list.slice(Number(p.get("from") ?? 0), Number(p.get("to") ?? list.length));
  const gap = Math.max(500, Number(p.get("gap") ?? 1500));
  const clips: Record<string, string> = mode === "voice" ? (await import("../../../lib/meal/turn/eval/audio/sessions.json")).default : {};
  const clip = (k: string) => (clips[k] ? new Blob([Uint8Array.from(atob(clips[k]), (c) => c.charCodeAt(0))], { type: "audio/wav" }) : null);
  for (let i = 0; i < todo.length; i++) {
    setState(`running ${arm} ${mode} ${i + 1}/${todo.length} ${todo[i].key}`);
    const rec = await runSession(todo[i], arm, mode, clip, gap);
    localStorage.setItem(STORE, JSON.stringify([...saved(), JSON.stringify(rec)]));
    if (arm === "a+b" && mode === "typed") {
      steps.push(...rec.steps);
      setMetrics(JSON.stringify(stageBMetrics(steps), null, 2));
    }
    setLines((x) => [...x, { k: rec.k, m: mode, h: 200, ms: null, r: { arm, ok: rec.steps.filter((s) => s.ok).length, of: rec.steps.length, fb: rec.steps.map((s) => s.fb ?? s.src ?? s.why ?? "").join(" ") } }]);
    if (rec.steps.some((s) => /quota/.test(s.why ?? ""))) {
      setState(`stopped at ${i + 1}/${todo.length}: quota`);
      return;
    }
    await new Promise((r) => setTimeout(r, gap));
  }
  setState(`done ${arm} ${mode} ${todo.length}/${todo.length}`);
}

/**
 * Draws the saved lines, gzipped, as coloured 6 px cells (3 bits each) over the page, so a screenshot carries them
 * out of the browser. Part n holds bytes n × 11242 onwards, after a 4-byte length.
 */
async function drawExport(canvas: HTMLCanvasElement, part: number) {
  const text = saved().join("\n");
  const gz = new Uint8Array(await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer());
  const per = 11242; // 30,000 cells × 3 bits, less the 8-byte header
  const chunk = gz.subarray(part * per, (part + 1) * per);
  const bytes = new Uint8Array(8 + chunk.length);
  new DataView(bytes.buffer).setUint32(0, gz.length);
  new DataView(bytes.buffer).setUint32(4, part);
  bytes.set(chunk, 8);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#808080";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const B = 6, cols = 240;
  let bit = 0;
  const get = () => (bytes[bit >> 3] >> (7 - (bit++ & 7))) & 1;
  for (let cell = 0; bit < bytes.length * 8; cell++) {
    const r = get(), g = bit < bytes.length * 8 ? get() : 0, b = bit < bytes.length * 8 ? get() : 0;
    ctx.fillStyle = `rgb(${r * 255},${g * 255},${b * 255})`;
    ctx.fillRect((cell % cols) * B, Math.floor(cell / cols) * B, B, B);
  }
  return { total: gz.length, parts: Math.ceil(gz.length / per), lines: saved().length };
}

export default function EvalRunner() {
  const [lines, setLines] = useState<Line[]>([]);
  const [metrics, setMetrics] = useState("");
  const [state, setState] = useState("idle");
  const [exporting, setExporting] = useState(false);
  const started = useRef(false);
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    if (p.get("store") === "arms" || p.get("arms") === "1") STORE = "tablesay-eval:arms";
    if (p.get("clear") === "1") {
      localStorage.removeItem(STORE);
      setState("cleared");
    }
    if (p.get("export") !== null) {
      setExporting(true);
      requestAnimationFrame(() => canvas.current && drawExport(canvas.current, Number(p.get("export"))).then((x) => setState(`export ${JSON.stringify(x)}`)));
      return;
    }
    if (p.get("arms") === "1" && !started.current) {
      started.current = true;
      void runArms(p, setState, setLines, setMetrics).catch((e) => setState(`failed: ${String((e as Error).message).slice(0, 120)}`));
      return;
    }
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
        // A provider that's busy (503) or slow is retried twice; the recording is the reply itself. A quota error is
        // never retried, and stops the run: more calls only spend what's left of the key's limit.
        let line = await runOne(todo[i], mode, i);
        for (let t = 1; t <= 2 && !line.r && (line.h >= 500 || line.h === 0 || /provider 5\d\d|timeout/.test(line.e ?? "")); t++) {
          await new Promise((r) => setTimeout(r, 6000));
          line = { ...(await runOne(todo[i], mode, i)), tries: t + 1 };
        }
        setLines((x) => [...x, line]);
        if (/quota/.test(line.e ?? "")) {
          localStorage.setItem(STORE, JSON.stringify([...saved(), JSON.stringify(line)]));
          setState(`stopped at ${i + 1}/${todo.length}: quota`);
          return;
        }
        localStorage.setItem(STORE, JSON.stringify([...saved(), JSON.stringify(line)]));
        if (i < todo.length - 1) await new Promise((r) => setTimeout(r, gap));
      }
      setState(`done ${todo.length}/${todo.length}`);
    })();
  }, []);

  return (
    <main style={{ padding: 16, fontFamily: "monospace", fontSize: 12 }}>
      {exporting && <canvas ref={canvas} width={1440} height={750} style={{ position: "fixed", top: 0, left: 0, width: 1440, height: 750, zIndex: 99999 }} />}
      <h1 style={{ fontSize: 16 }}>Tablesay evaluation</h1>
      <p id="state" style={exporting ? { position: "fixed", top: 760, left: 16, zIndex: 100000, margin: 0 } : undefined}>{state}</p>
      {metrics && <pre id="metrics">{metrics}</pre>}
      <pre id="out" style={{ whiteSpace: "pre-wrap", wordBreak: "break-all" }}>
        {lines.map((l) => JSON.stringify(l)).join("\n")}
      </pre>
    </main>
  );
}
