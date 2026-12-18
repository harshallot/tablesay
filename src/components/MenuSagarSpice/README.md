# Menu Sagar spice slider

Copy this directory into your app’s components folder. The slider uses React, TypeScript, CSS Modules and Canvas 2D. It needs no packages beyond the app’s existing Next.js setup. Keep the menu’s current heading, container, form actions and font classes. The standalone preview adds its own header, helper text and replay button.

## Use it in a client component

```tsx
"use client";

import { useState } from "react";
import SpiceSlider, { type SpiceLevel } from "./MenuSagarSpice/SpiceSlider";

export function SpicePicker({
  onApply,
}: {
  onApply: (preference: SpiceLevel | null) => void;
}) {
  const [draft, setDraft] = useState<SpiceLevel>("medium");

  return (
    <section>
      <h2>Kitna teekha?</h2>
      <SpiceSlider value={draft} onChange={setDraft} label="Kitna teekha?" />
      <button type="button" onClick={() => onApply(draft)}>Apply</button>
      <button type="button" onClick={() => onApply(null)}>No preference</button>
    </section>
  );
}
```

Replace the example buttons with the app’s existing actions. Keep the draft local while dragging. Apply only on confirmation. The initial illustration is a preview and should not filter the menu on mount. Preserve the existing guest preference when reopening. No heat is a genuine selection. No preference clears the filter.

## Connect menu data

| Value | Tooltip | Artwork |
| --- | --- | --- |
| none | No heat | Cooling leaf |
| mild | Low | One chilli |
| medium | Medium | Two chillies and a growing flame |
| hot | High | Three chillies and a larger flame |
| extreme | Extreme | Four chillies with a bright rim and a shadowed centre |

The five-stop configuration is the default. When a menu only supports the four original heat values, pass `levels={["none", "mild", "medium", "hot"]}` and a value in that list. The illustration follows the semantic heat level, even when the visible stops change. Map other backend keys at the boundary. Do not send an unsupported kitchen setting or automatically change any order line.

## Interaction and styling

- The native input owns touch, mouse and keyboard stepping. A 48px-high area lets guests tap and drag. A short press on the current stop reveals its label without changing the preference.
- The tooltip follows each stop during a press. Releasing, cancelling, leaving the page or losing focus hides it. Keyboard focus and arrow keys show it, and Escape dismisses it. Screen readers always get the current text through aria-valuetext.
- The heading stays in the app. Tooltip and replay typography inherit the surrounding font, with no font imports. Use the parent’s existing text class via `className`. The default brand ink is `#C0391F`. The slider reads `--ms-brand` if present. Optional CSS variables are `--spice-paper` and `--spice-ink`.
- Optional props include `labels={{ mild: "Low", hot: "High" }}`, `disabled`, `showReplay`, `replayLabel` and `label`. Tapping the artwork replays the selected animation. The extra replay button is off by default.
- Keep the component mounted during value changes. A React key tied to the selected heat would reset the animation and interrupt dragging. Do not animate the parent height as the tooltip appears.
- Reduced motion renders the settled illustration. The component stops scheduling frames for idle low levels and when scrolled out of view.

## Checks in the app

At 320px and 390px widths, press both endpoints, slide across all values and release outside the track. Check the first and last bubbles against the card edges. Try a vertical page scroll over the control, then Tab, arrows, Home, End and Escape. Verify the app’s actual type, larger text, reduced motion and iPhone Safari. Confirm that a draft is applied only by the existing action.
