# MCR Design Principles

The organization Principles → Basics → Components follows the Predix principle described in the project brief. The MCR is an internal scope of its own; this document claims no Predix library or complete Material 3 implementation.

1. **Existing capabilities are preserved.** Merging and refactoring must not remove any way of operating. Check: the same prompt revision and the same workflow are reachable before and after the restructuring, light/dark on every route.
2. **One language of the interface.** All views use the same color roles, controls, status displays and dialog foundations. Check: no color values or theme overrides in feature CSS.
3. **Evidence before success signals.** Build, stack, setup, review and data freshness are separate statements. Check: a passed build does not turn an unknown stack/setup status green.
4. **Control has an explicit boundary.** Read-only observation does not become write permission through a UI button. Check: simulation is labeled, permissions/approvals would have to be enforced server-side.
5. **Accessible states are part of the building block.** Focus, keyboard, labeling and status text belong to the component. Check: both themes, long German text, narrow viewport, dialog focus and reduced motion. Do not derive a blanket WCAG certification from this partial check.
6. **Context stays visible.** A task has product goal, responsible agent, source and acceptance. Check: the project brief is accessible, its content is distinguishable from run evidence and generated prompts.
7. **One leading working copy.** Changes of this task live in the approved project folder. Check: preview and files come from exactly this `mcr/`.
