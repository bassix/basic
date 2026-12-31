# MCR Component Catalogue

This catalog describes existing building blocks of the HTML mock and the contracts for their later component version. DOM IDs serve assignment/controllers, CSS classes serve styling.

| Building block | Data contract | States | Accessibility | Style owner |
| --- | --- | --- | --- | --- |
| Theme toggle | `theme: light \| dark` | both themes, storage unavailable | button name states the target, pressed state, keyboard | controls + theme.js |
| Button | `label: string`, `disabled: boolean`, `variant: default \| primary \| soft` | default, hover, focus, disabled | native button, meaningful name | controls.css |
| Field | `label: string`, `value: string`, `error?: string` | editable, invalid, disabled | label association; error text instead of only a red border | controls.css |
| Status badge | `label: string`, `tone: neutral \| success \| warning \| danger \| info` | known/missing/old data | text in addition to color | status.css |
| Panel | title and content slot | content, empty, error note | structured headings | panels.css |
| Detail dialog | `title: string`, content slot, actions | open, closed | native dialog, label, Escape, focus return | dialogs.css |
| Evidence data | source, timestamp, quality status, evidence ID | known, unknown, stale, inferred | readable labels/table headers | data-display.css |
| Phase list | definition snapshot and separately simulated run status | held, planned, active, done | filter labels, text status | patterns/phases.css |
| Event stream | event list with provenance and time | empty, filter, entries | time elements, readable history | patterns/event-stream.css |
| Credential reference picker | optional allowlisted non-production environment/account names from existing QA metadata | loading, available, unavailable; task submission remains usable | native checkboxes with visible names and fieldset legend; text-only; never calls Reveal or places usernames, IDs or secret values in prompt | agent-workspace.css + workbench.js |
| Agent workspace | task, prompt revision, agent selection, demo flow | draft, run, budget exhausted, review | fieldset, tabs, error/status messages | patterns/agent-workspace.css |
| Learning workflow | candidate version, check, review, approval, audit | invalidated, checked, blocked, approved, rollback | named steps, disabled actions with explanation | patterns/learning-workflows.css |
| Project context | brief ID, summary, source section, SHA-256 | versioned snapshot, source changed | native details/summary, text instead of injected Markdown | patterns/project-context.css |
| Service directory | checked groups, service URLs, HTTP reachability and check time | green reachable, red unreachable, neutral unconfigured; compact rows inside collapsible groups | native details/summary, text with color, full link destination, keyboard controls; mobile opens Local Docker initially, other groups remain one tap away | patterns/monitoring.css + views/services.js |
| Environment table | environments with state, origin, optional reason and fixed core service columns | running, running with a fault, not running, unreachable, not configured; service states reachable, fault, off, not started, unavailable; cards below 1000px | screen-reader caption, scope headers, symbol plus text status, full link title, data-label card labels, 44px mobile link targets | patterns/monitoring.css + views/services.js + lib/service-overview.js |
| Queried record list | fixed source kind, query/filter/sort/page, bounded records, matching/known totals, revision and quality, pending update | loading, complete empty, partial, unavailable, retained previous generation, explicit insertion | labelled controls, keyboard-scrollable records, mounted focus/query/sections, deliberate updates and selected evidence dialog; no hidden-route polling | patterns/entry.css + lib/query-list-controller.js + lib/query-list-view.js |

Do not create a new local copy of a button or a color role in feature files. Domain patterns compose these building blocks. For a live component library, today's class names are to be turned into type-safe inputs; the mock does not yet claim this library.

Diagnosis composition (#642): source/permission cards use native details with persistent open state and text status. Bounded lists expose metadata, search/filter/page controls and lazy fact disclosures. Actual anomalies and runner limits stay visible before optional historical comparisons. Saved task prompts/results and selected retrospective text use the shared detail/disclosure world; the native modal host is outside the routed areas. No feature owns a separate theme or navigation style.

Operator-list follow-ups (#824): source cards align independently at the top of their grid; opening one never stretches a closed neighbour. Attention rows wrap text and links with an explicit token gap. Archive headers show date/count only; native Coverage disclosures retain the exact import note and all reason counters, staying open across refreshes. Archived Activity rows have no message action; their shared scope note explains that once. The skip link keeps its existing fixed focus styling, focuses the main landmark and preserves the active route.

List paging pairs labelled numeric fields with the previous/next actions and a page summary. Each list remembers its page and size in this browser. Filters restart at page one. The Activity tree uses compact indents, a distinct disclosure target and a separate message action in both themes.
