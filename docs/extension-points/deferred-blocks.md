# Deferred blocks

Deferred blocks whose operable controls (tabs, buttons, forms or disclosures with Angular logic) are present in the server HTML use `@defer (on idle; hydrate on interaction)`: the click or key starts hydration and owns replay. Never use `hydrate on viewport` alone or together with interaction for these blocks. Keep controls accessible in the server HTML and let Angular handle replay; no second click is needed.

A block whose content renders on the client keeps `hydrate on viewport`. An empty server block has no interaction target, so interaction hydration would never start. The newsletter blocks on the start and managed pages follow this rule: their forms can appear only after hydration.

Blocks that must start by themselves, such as motion or autoplay, keep `hydrate on viewport`; any controls they contain are early-click-safe only after hydration. Angular 22.2.7 returns early when replay requests hydration for a block already hydrating from its viewport trigger, skipping the replay callback and leaving the click queued as hydration removes its `jsaction` metadata (issue #1982, known limitation).

The public root contains an empty `@defer (hydrate never) {}` block to enable Angular 22's incremental-hydration runtime on its first render (issue 1982). Keep it when extending the root: the provider enables replay, but the runtime is activated by a template with a hydrate trigger. Waiting for a routed page's template can let replay cache a null block registry before that template renders. The empty root block adds no visible content; interactive page blocks retain their own hydration triggers.
