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

## Menu home hero: the waiter's pad (latest, approved)

`waiters-pad/index.html` + `waiters-pad/pad.js` is a runnable page (open index.html in a browser). It is the **latest reference for the Menu home hero and docked mic strip**, and it supersedes Main.dc.html where they differ:
- The pad cover shows the Tablesay bell logo (no tile, no keyline) above the word "Tablesay", with no underline. `pad.js` `wordmark()` is the source: port that function into `src/lib/pad/notepad.ts` (the motion code is otherwise identical).
- Hero: mango card with the pad (tap = start talking), "Not sure what to order?", "Ask or type a dish, a budget, who's eating…", and a live line showing the guest's words while listening.
- Waiter bubble with the logo avatar, hint chips, Plan a round, Veg / Jain / Mild / Under ₹200.
- Docked mic strip: a red/saffron glow that drifts very subtly at rest and noticeably faster while listening or thinking; "Tap to talk" / "Listening…" / "Thinking…"; level bars; input and Send below.
Speech in that page is simulated; the app uses the real mic level as it does today.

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

## Scenario cases (`cases/`)

`cases/CaseG{1-9}{a,b,c}.dc.html`: nine example conversations, three steps each, showing how components compose turn by turn. Use them as layout examples only. Several show features that aren't built or are out of scope (G1 welcome back, G2 in a hurry, G3 occasion, G8 feedback, and G9 switch language, which is out because the app is English only); don't build those from here.
- G1 Welcome back, the usual? · G2 How much time? · G3 Celebrating anything? · G4 Explain a dish · G5 What are you craving? · G6 Two people, two needs · G7 Ask for things · G8 How was it? · G9 Switch language

## Not exported

Components set aside for later (PortionPlanner, DrinkPairing, ProteinGoal, KitchenTracker, ChangeOrder, TodaysSpecial, PopularNow, TableVote, WelcomeBack and others) stay in the canvas artifact, out of scope for this plan.
