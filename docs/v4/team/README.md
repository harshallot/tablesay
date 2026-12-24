# The Tablesay team

Type `/chief-of-staff` in Claude Code, followed by what you want done. For example: `/chief-of-staff fix what happens after someone says "neither"`.

The chief of staff works in your main session and briefs the agents in `.claude/agents/`.

| Agent | Owns | Edits |
|---|---|---|
| `qa` | Reproducing and retesting flows | `tests/` |
| `system-designer` | Root causes and fix design | Nothing |
| `conversation-engineer` | Prompts, turns, voice and evals | Its files |
| `builder` | All other app code | Its files |
| `ux` | Flow specs and copy | `docs/v4/team/specs/` |
| `ui-designer` | Canvas match, motion and polish | CSS and markup |
| `safety-reviewer` | Food safety, prices and code review | Nothing |
| `researcher` | Sourced answers to specific questions | Nothing |

These limits are instructions. The tool lists don't enforce folders, and agents with Bash could still write files, so the chief of staff checks each diff.

## Working files

- [BACKLOG.md](BACKLOG.md): what is broken, in priority order
- `specs/`: one flow spec per file, written by `ux`
- [LOG.md](../LOG.md): what shipped and how it was checked

## Report format

Every agent ends with:

1. **Result:** the answer or outcome in one or two sentences.
2. **Evidence:** commands run and their results, `file:line` references and screenshot paths.
3. **Changed:** files edited, or "none".
4. **Not verified:** anything unchecked, including flows tested only with scripted model replies.
5. **Next:** the next step and which agent should take it.

## Taste skill

`.claude/skills/design-taste-frontend/` is an unmodified copy of [Taste Skill](https://github.com/Leonxlnx/taste-skill) 2.6.0, from the compact release ZIP (MIT). Only `ui-designer` should use it.

ZIP SHA-256: `9b7262eb51a2d6c08e924ccf037743f3dc72870dd9405ddf4d73c56a29e67c02`

This package has no Stop hook. The full repository and plugin do, so review the new files before upgrading or switching packages.
