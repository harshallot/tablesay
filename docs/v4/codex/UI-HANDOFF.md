# Tablesay UI handoff

This pass supplies the questions, actions and bare controls. The visual pass owns the canvas layout, artwork, timing and reduced-motion alternatives. Start in [the canvas index](canvas/README.md).

## Shared question controls

`src/lib/meal/openui/registry.tsx` renders the question components. The host builds options in `openui/brief.ts` and `elicitation.ts`. Use the supplied action map and option order. Every button's `data-action` is its actual ID. Send that ID through the existing `@Do` handler. Never construct an action from a displayed price, count or label.

- `.question-prompt`, `.question-options`, `.question-option` are shared. A button's `data-state` is `available`, `selected`, `confirm` or `change`.
- Below, `Q` means the host question ID including its `q_` prefix. Draft edits recompose the turn. Confirmation and any dependent tasks share one inverse. The latest answer on the current turn gets a `confirmed` row. `change_answer` reopens that answer only while it is the latest undoable write.
- Keep the confirmed row distinct from a live question. Preserve keyboard focus on edits and expose the selected state without motion.

## ChoiceChips

[ChoiceChips](canvas/ChoiceChips.dc.html) and [states](canvas/ChoiceChipsStates.dc.html)

| Canvas state | Hook on `.choice-chips` | Interaction and motion for the UI pass |
| --- | --- | --- |
| Single, stacked | `data-state="single"` | One tap answers. Pop the row, draw the tick and fold. |
| Multi, wrapped | `multi` | Toggle the requests meant by an ambiguous task reference. Pop checked chips and show a gold tick. Done applies the selection together. |
| Confirmed | `confirmed` | Fold to the answer and Change. |

Single actions use the issued `Q_<index>` or question-specific suffixes such as `_skip`, `_y`, `_n`, `_s`, `_menu` and `_edit`. Multiple choices use `edit_Q_<index>`, `Q_confirm` and `Q_skip`. The existing transcript confirmation is separate at `.v4-question[data-state="heard"]` with `q_heard_yes`, `q_heard_edit` and `q_heard_no`.

## PartySize

[PartySize](canvas/PartySize.dc.html) and [states](canvas/PartySizeStates.dc.html)

`.party-size` maps Default → `default`, Table for two → `table-for-two`, Big group → `big-group` (10+) and Confirmed → `confirmed`. Read `data-adults` and `data-kids` while editing. People hop in and the number bumps, then the card folds to its summary. Use the big-group cue for joining tables.

`edit_Q_adults_dec`, `edit_Q_adults_inc`, `edit_Q_kids_dec`, `edit_Q_kids_inc` and `Q_confirm` are issued only where valid. Adults plus kids give the total. A positive child count creates a kids subset. DietMix handles the count when diets are involved.

## SpiceLevel

[SpiceLevel](canvas/SpiceLevel.dc.html) and [states](canvas/SpiceLevelStates.dc.html)

`.spice-level` uses the Four-level menu. No heat → `none`, Mild → `mild`, Medium → `medium`, highest heat → `hot`, Confirmed → `confirmed`. Extreme is reference artwork only. The catalogue has no fifth level. Animate the cooling leaf, chilli count, flame and rim as intensity changes. Carry the heat colour into the confirmed badge.

`edit_Q_none`, `edit_Q_mild`, `edit_Q_medium`, `edit_Q_hot` and `Q_confirm` set the cap for the audience in the prompt, or the whole table.

## BudgetPicker

[BudgetPicker](canvas/BudgetPicker.dc.html) and [states](canvas/BudgetPickerStates.dc.html)

`.budget-picker` maps Light → `light`, Proper meal → `proper-meal`, Table total, feast → `feast` with `data-mode="table"`, and Confirmed → `confirmed`. Modes are `head` and `table`. Land the dal and roti, spring in the bowls, add steam and shine the full rim. Fold on confirmation.

`edit_Q_head`, `edit_Q_table`, `edit_Q_tier_0` through `edit_Q_tier_2`, `Q_confirm`. If the count was skipped, `Q_skip` lets the guest continue. The caps use the median available snack price, then add a main, then a starter and dessert. Table mode multiplies by headcount. Confirm always stores the upper bound in paise for the whole table.

## Menu home

[Approved pad](canvas/waiters-pad/index.html), [pad source](canvas/waiters-pad/pad.js) and [Main](canvas/Main.dc.html). The pad reference takes precedence for the cover, hero and dock. See `src/app/v4/_shell/MenuHome.tsx`, `Shell.tsx` and `src/data/menu-home.ts`.

- `.menu-home` has `idle`, `listening` and `thinking`. `.home-hero .home-pad` uses the static cover from `src/lib/pad/notepad.ts`. Keep the bell above Tablesay without an underline. Wire the idle drift, listening flip and ink, then page tear to the recorder in the UI pass. Keep the existing dock and reduced-motion behaviour. The recorder supplies the transcript after submission. Do not simulate live words.
- `home_talk` starts recording. `.home-text` uses `home_type` to focus the docked input. `.home-greeting` reuses the existing waiter and `home_hint_0` through `home_hint_2`. `.home-plan` uses `home_plan`. Header `home_menu` scrolls up. `.latest-turn` marks the reload target.
- `.home-filters` uses `home_filter_veg`, `home_filter_jain`, `home_filter_mild` and `home_filter_under_200`. Show `selected` and `available`. Filters intersect. `home_browse` toggles `.home-browse` with `results` or `empty`. Use `home_add_<dishId>` for the catalogue row.
- `.home-favourites .home-favourite` switches from `idle` to `added`. Animate the count on `home_<key>_inc` and `home_<key>_dec`. The home key `dahi-batata-puri` points to the real `dahi-puri` row. Keep these shell controls outside model programs.

## Tests still needed

- Exercise single and multi choice, Change, Undo, refresh, stale taps and invalid or reordered OpenUI options.
- Cover vague and exact typed and spoken heat and budget turns, DietMix handoff, boundary counts, per-head arithmetic and eligibility after edits.
- Check combined filters, strict Jain, the ₹200 boundary, favourite steppers, menu navigation and mid-meal reload.
- Run both acceptance turns on the preview. Compare each state at 375 × 812 and check keyboard focus, mic access, the input dock and reduced motion.
