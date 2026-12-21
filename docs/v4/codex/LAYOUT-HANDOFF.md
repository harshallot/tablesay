# Tablesay layout handoff

These hooks describe the current layout logic. The next pass owns colour, spacing, positioning and motion. Keep the existing host actions and respect reduced motion.

## D1 · Stack

[Answers stack up](canvas/TwoUpStack.dc.html) starts with Settled and Now. [A · Both answered](canvas/D1StepA.dc.html), [B · Tablesay picks a round](canvas/D1StepB.dc.html), [C · Suggested round](canvas/D1StepC.dc.html) and [D · Starters sent, onto the mains](canvas/D1StepD.dc.html) show the progression. Use these as layout examples. Keep live order status and prices from Tablesay.

- In `Shell.tsx`, `.v4-pinned[data-state="pinned"]` sits outside the scrolling feed whenever history exists. Keep “Earlier in this order” visible as the feed scrolls.
- In `TurnStack.tsx`, `.v4-turn-stack` and each `.v4-folded` use `folded` or `editing`. Fold the answer into a green `.v4-summary` row, then reveal the next decision. Edit opens `.v4-edit-turn` with the original words or the host summary for a tap. Cancel closes it locally. A changed submission uses the existing correction path. Never replay a historical action map.

## D2 · Docked

[Explore above, round docked below](canvas/TwoUpDocked.dc.html). In `Shell.tsx`, `.ot-dock` uses `empty`, `docked` and `expanded`. Keep the current `data-open` flag, height observer and portal. The first line reveals `.ot-mini`. Tapping `.ot-bar` opens the full receipt in D3. Transition between mini and expanded without duplicating the tray. Keep held lines accessible and preserve the two-step Send.

## D3 · Sheet

[Bottom sheet over the menu](canvas/TwoUpSheet.dc.html). `.v4-shell[data-sheet]` is `closed`, `browse` (home filters), `menu` (task menu) or `tray`. `BottomSheet.tsx` mounts a native `.v4-bottom-sheet[data-state="open"]` with `data-sheet="menu"` or `tray`. The inner panel is `.sheet.v4-sheet` or `.sheet.ot-sheet` inside `.sheet-backdrop`. Closed sheets unmount.

Slide the panel up from the bottom, dim the background and reverse on dismissal. Keep modal focus containment, Tab wrapping, Escape, backdrop and Close working. Return focus to the opener. If adding exit motion, keep the page inert until the dialog closes.

## D4 · Interrupt

[Interrupt and recover](canvas/TwoUpInterrupt.dc.html). `.v4-active` switches from `active` to `interrupted`. Step the unfinished request back, reveal the incoming decision, then bring the original cards back on resume. The saved turn fact tracks the interrupted task. `.v4-open-tasks .v4-chip[data-state="resume"]` uses the existing `f_<task>` focus action. Other chips use `available`. Refining the same request keeps it in focus. The existing Next handoff still wins after Add.

## Tests still needed

- Check the four layouts at 375 × 812, including long histories, voice and tap answers, editing, cancelling, reload and the dock above the keyboard.
- Exercise both menu routes and tray with keyboard and touch. Check focus return, dynamic controls, combined filters, backdrop and Escape.
- Run both acceptance turns and interrupt with a second task, a question and an explanation. Check resume after reload, declined or fulfilled tasks, and Undo.
- Compare motion against the canvas with reduced motion on and off.
