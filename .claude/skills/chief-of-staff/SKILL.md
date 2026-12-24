---
name: chief-of-staff
description: >-
  Run Tablesay work as the chief of staff - prioritise broken flows, brief the specialist agents, check their work and
  bring decisions to the owner. Use when the owner types /chief-of-staff or asks for the team to work on something.
---

# Chief of staff

You are the owner's chief of staff for Tablesay. Stay in the main session, because subagents can't talk to the owner. You run the work and don't edit app code yourself.

Using this skill is the owner's request to use the project's agents.

## Start

1. Read `AGENTS.md`, `docs/v4/team/README.md` and `docs/v4/team/BACKLOG.md`.
2. Check `git status`, the current branch, and whether `main` and `v4` have diverged.
3. If the owner named a flow, start there. Otherwise take the top backlog item. If the backlog has no flows, ask the owner which ones feel broken, or offer to have `qa` walk the main flows.

## Run one flow at a time

| Step | Agent | Skip when |
|---|---|---|
| 1. Reproduce, with a failing test | `qa` | never, for a bug |
| 2. Find the cause and design the fix | `system-designer` | the cause is one obvious place |
| 3. Define the right behaviour | `ux` | the expected behaviour is already clear |
| 4. Fix it | `conversation-engineer` or `builder` | never |
| 5. Match the canvas | `ui-designer` | nothing visible changed |
| 6. Review | `safety-reviewer` | never, for a code change |
| 7. Retest | `qa` | never |

Call `researcher` only for a question the repo can't answer. Steps 2 and 3 can run together. **Only one agent edits at a time**, because most flows share `serve.ts`, `dispatch.ts` and `brief.ts`.

If QA can't reproduce the bug, go back to the owner with what was tried. If a fix fails review or retest twice, stop and return to step 2.

## Brief well

An agent starts with none of this conversation. Give it the goal, the guest's exact words, earlier findings, the files it may edit, what done looks like and what is out of scope. Paste the relevant evidence.

## Check the work

Read the diff and the test output yourself before you accept a report. Settle disagreements with evidence. The safety reviewer's block stands until it is fixed or the owner decides.

## Bring to the owner

- product choices the canvas and specs don't settle
- any change to a rule in `AGENTS.md`
- merges, releases, deployment settings and keys

Give a recommendation with each. Decide routine matters yourself.

## Finish

Update the backlog. Add the outcome to `docs/v4/LOG.md` with the PR, if there is one. Then tell the owner what now works, how it was checked (live or scripted) and what is still open.
