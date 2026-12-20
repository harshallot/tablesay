# Canvas exports

These are the Tablesay canvas designs, exported on 20 December 2026. Treat them as **reference markup and CSS**, not as runnable pages.

Each file expects a `support.js` design runtime that isn't included, so opening one in a browser won't render it properly. Read the HTML and the `<style>` blocks, and match the class structure, spacing, colours, type, copy and keyframes in the React components.

**Copy rules:**

- English only. A few older flow files (`Compare`, `DirectOrder`, `Discovery`, `OnlyOneMild`, `Tasting`) have Spanish titles. Use their layout only, never their language.
- The product is called Tablesay. Ignore any other name you find.

## Brand

| File | What it is |
|---|---|
| `BrandSheet.dc.html` | Colours, type, logo use and voice. **The source for the CSS tokens.** |

## Components (task 6, in build order)

| Component | Design | All states |
|---|---|---|
| DishCard | `DishCard.dc.html` | `DishCardStates.dc.html` |
| OrderTray | `OrderTray.dc.html` | `OrderTrayStates.dc.html` |
| WaiterVoice | `WaiterVoice.dc.html` | `WaiterVoiceStates.dc.html` |
| ChoiceChips | `ChoiceChips.dc.html` | `ChoiceChipsStates.dc.html` |
| DishCompare | `DishCompare.dc.html` | `DishCompareStates.dc.html` |
| DishExplainer | `DishExplainer.dc.html` | `DishExplainerStates.dc.html` |
| StatusNotice | `StatusNotice.dc.html` | `StatusNoticeStates.dc.html` |
| DietMix | `DietMix.dc.html` | `DietMixStates.dc.html` |
| Dish detail sheet | `DishDetail.dc.html` | |
| Order sheet | `OrderSheet.dc.html` | |
| Allergy hold | `AllergyHold.dc.html` | |
| PartySize (C3) | `PartySize.dc.html` | `PartySizeStates.dc.html` |
| SpiceLevel (C5) | `SpiceLevel.dc.html` | `SpiceLevelStates.dc.html` |
| BudgetPicker (C6) | `BudgetPicker.dc.html` | `BudgetPickerStates.dc.html` |
| Server view | `ServerView.dc.html` | |

## Screens and layouts

| Screen | Files |
|---|---|
| **Menu home** | `Main.dc.html` is the chosen design. `MainB`–`MainH` are explorations. |
| Layouts D1–D4 | `TwoUpStack` (D1), `TwoUpDocked` (D2), `TwoUpSheet` (D3), `TwoUpInterrupt` (D4) |
| Mixed-diet walkthrough | `D1StepA`–`D1StepD` |
| Start scenarios | `StartS1`–`StartS5b` (all said at once, a single dish, a large group, voice unclear, Jain group) |
| Branches | `BranchBudget`, `BranchCheaper`, `BranchDiets`, `BranchHint`, `BranchMenu`, `BranchMilder`, `BranchNotYet`, `BranchSee` |
| Guide | `GuideStart`, `GroupSetup`, `Compare`, `DirectOrder`, `Discovery`, `OnlyOneMild`, `Tasting` |
| The whole flow | `FlowPlay.dc.html` (playable flow), `FlowMap.dc.html` (how the screens connect) |
| Canvas layout data | `canvas.json` |

## Not exported

Components set aside for later (PortionPlanner, DrinkPairing, ProteinGoal, KitchenTracker, ChangeOrder, TodaysSpecial, PopularNow, TableVote, WelcomeBack and others) stay in the canvas artifact, out of scope for this plan.
