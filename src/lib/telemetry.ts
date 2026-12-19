// Lifecycle timings for the test build: which stage a request reached and how long it took. Anonymous flow
// ids and stage names only: never audio, words, dishes, diner details or personal goals. Kept in this tab's
// session storage (the last 100 marks) for the device checks; nothing is sent anywhere.
const KEY = "menu-sagar:lifecycle";
let flow = "";
let t0 = 0;
const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

/** Starts a new flow at a deliberate gesture: a mic tap, a typed request, an example tap. */
export function beginFlow(mode: "voice" | "typed" | "example" | "tap") {
  flow = Math.random().toString(36).slice(2, 8);
  t0 = now();
  mark("gesture", mode);
}

/** Records one stage of the current flow. `detail` is a fixed word (a reason or status), never free text. */
export function mark(stage: string, detail?: string) {
  if (typeof sessionStorage === "undefined") return;
  try {
    const all = JSON.parse(sessionStorage.getItem(KEY) ?? "[]") as unknown[];
    all.push({ flow: flow || "none", stage, ms: Math.round(now() - t0), ...(detail ? { detail: detail.slice(0, 24) } : {}) });
    sessionStorage.setItem(KEY, JSON.stringify(all.slice(-100)));
  } catch {
    /* timings are optional */
  }
}

export function readLifecycle(): { flow: string; stage: string; ms: number; detail?: string }[] {
  try {
    return JSON.parse(sessionStorage.getItem(KEY) ?? "[]");
  } catch {
    return [];
  }
}
