# Tablesay: demo film brief (v3)

**Product:** Tablesay. Scan the QR at your table and say what your group wants. Each request gets its own screen: dishes to choose from, a side-by-side, a spice picker, a running order.
**Message:** The right screen for what you just said.
**For:** Burn the Chat judges, Application track. They score usefulness, interface fit and UX polish.
**Length and format:** 55-60 seconds, 1920x1080, 30 fps, MP4. No motion blur. One 16:9 master only: no vertical, square or GIF versions.
**End card:** Tablesay logo, "Just say it at the table.", "Built with OpenUI".

## The rule that matters most

The app footage is a real phone recording, and `assets/components/` holds real captures of the app's own components. Leave their contents alone: do not rebuild, redraw or fake any app screen. You may trim dead time before I speak. Do not speed up the wait between my speech and the app's reply.

## Shots

| Time | File in `assets/` | Picture | Text on screen |
|---|---|---|---|
| 0-3s | none | Words land fast, then collapse into the mic | "Four people. Two vegans. One waiter." |
| 3-19s | `1-group.mp4` | One sentence becomes separate choices for each half of the table | Caption my speech |
| 19-27s | `2-change.mp4` | The vegan dishes change, the rest of the order stays | Caption, then "It remembers the table." |
| 27-34s | `3-compare.mp4` | Two dishes side by side. My tap picks one | Caption |
| 34-47s | `components/` | **The wall.** See below | See below |
| 47-53s | `5-send.mp4` | The order, then "Confirmed by your server" | "Your server confirms it." |
| 53-58s | none | End card | As above |

## The wall (34-47s): the moment people should remember

The idea: every kind of answer has its own component, and the conversation picks which one comes next.

1. **Four solos, about 1.3 seconds each.** The line a guest might say types on, then its component lands and plays through its states with quick cuts between the numbered stills. Speed up slightly from one to the next.

| Guest line | Component | Play these stills |
|---|---|---|
| "Something spicy" | SpiceLevel | `spice-level-2`, `-3`, `-4` |
| "Cheap snacks for the table" | BudgetPicker | `budget-picker-1`, `-2`, `-3` |
| "How many starters do we need?" | PartySize | `party-size-1`, `-2`, `-3` |
| "Who eats what?" | DietMix | `diet-mix-1`, `-2`, `-3` |

2. **The reveal, about 3.5 seconds.** On the last one, pull the camera straight back. That component turns out to be one tile in a wall, and the other eleven snap in around it in a fast ripple. The multi-state tiles keep changing.
3. **The hold, about 4 seconds.** The wall settles, large enough that each component can be told apart. Text: "12 custom components." then "The conversation picks the next one." Then push into the OrderTray tile, which becomes the next shot.

The twelve, one tile each: WaiterVoice, ChoiceChips, PartySize, SpiceLevel, BudgetPicker, DietMix, DishCard, DishCompare, DishExplainer, OpenTasks, StatusNotice, OrderTray. Set the component name small under each tile.

- Take DishCard and DishCompare from clean frames of `1-group.mp4` and `3-compare.mp4`, and DishExplainer from `dish-explainer.png`.
- If a tile's source is missing, leave the tile out and change the number to match. The number on screen must equal the tiles shown.
- Keep each capture's own proportions. Mix large and small tiles instead of forcing equal boxes: SpiceLevel, BudgetPicker and WaiterVoice get the most space.

## Throughout

Show my taps with a small touch ring: this is an interface you use, not a chat you read. When a new kind of screen appears in the phone footage, push in on it and hold for at least 1.5 seconds.

If a clip is missing, leave its shot out and give the time to the others. If it runs long, cut `2-change` first. Never cut the wall, and never go past 60 seconds.

## What I say

1. "We're four. Two of us are vegan. Get two masala chaas, and suggest a smoky starter for the vegans and something with paneer for the others."
2. "Neither of those for the vegans, anything else?"
3. "Paneer tikka or hara bhara kebab?"

If a recording differs from these lines, caption what I actually say.

## Brand

- Take colours, fonts and the logo from the repo (`harshallot/kesar-lantern-table`, branch `v4`). This is a supplied brand: use its reds, saffron and cream as they are, even where your house rules would avoid them.
- The name is Tablesay. No other product or restaurant name appears anywhere.
- English only.

## Sound

- My recorded voice leads. Keep it clear.
- Quiet interface sounds on the opener, wall and end card only: one soft tick per tile as the wall ripples in. No music unless `assets/track.mp3` exists; if it does, keep it well under my voice.
- The app never talks back, so add no AI voice or voiceover.

## Do not

- Say that AI designs every screen, or claim ratings, user numbers, or kitchen or payment integration.
- Say or imply that Tablesay guarantees food is allergy-safe.
- Show API keys, the staff PIN screen, notifications or browser tabs.

## How to work

1. Ask nothing unless every clip is missing. Make sensible choices and list them at the end.
2. Render a rough full-length cut first and give me the file before polishing.
3. Then polish in this order: the wall, caption accuracy, footage legibility, opener, end card.
4. Keep the latest complete MP4 at `out/tablesay-demo.mp4` at all times, so I can stop you at any point.
