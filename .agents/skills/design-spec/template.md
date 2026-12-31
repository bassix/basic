# Design spec: TITLE (#ISSUE)

Designer: AGENT AND MODEL · Date: YYYY-MM-DD · Kind: full or short · Challenge: none, or won against WHOM because WHY

## 1. Goal

One sentence: who does what on this screen, and what is better afterwards. Then what is out of scope.

## 2. Reference

Website, admin area or e-mail. The accepted screen this follows (route and name) and what is taken from it. For an admin page its mode: `workspace`, `form` or `reading`.

## 3. Reuse

| Need | Existing component or pattern | Where |
|---|---|---|
| Example: filter a list | `bx-action-bar` with `bx-search-field` and `bx-select` | `frontend/libs/core/components/action-bar`, as in the contact inbox |

New pattern, only when nothing fits: what it is, why no existing one fits, and its style guide entry.

## 4. Layout

Regions from top to bottom with their components, tokens and roles, per width:

- 390 px:
- 1024 px:
- 1440 px:
- 3840 px (layout changes only):

## 5. States

| State | What the person sees |
|---|---|
| Empty | |
| Loading | |
| Error (load, save, validation, rate limit) | |
| Long content (longest language, many rows, an 80-character title) | |
| No permission | |
| Success | |

## 6. Light, dark and themes

Roles used and anything that differs between the schemes. No hex and no pixel value outside the tokens.

## 7. Copy

The final English text of every heading, label, hint, button, message and empty state, in the tone of `design/principles.md`. For each hint: where it sits, that it takes the width of its page, and whether it can be dismissed.

## 8. Behaviour and accessibility

Keyboard order, where focus goes after an action, live regions, which actions ask for confirmation, what closes when its job is done.

## 9. Acceptance

The `design/ui-checklist.md` items that apply (by number) and the points of this spec that are easy to get wrong, as a list the reviewer and the Product Owner tick.

## 10. Open questions

None, or one `Question:` line per decision the Product Owner has to take.
