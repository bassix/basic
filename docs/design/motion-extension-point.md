# Motion extension point: design (#1958)

Status: approved, #1958 comment 45911. Inputs: #1958 (comment 45879), the build-out's list of 20 animated rows and its four ways (2026-12-02).

Updated by #2616 (one quiet sign per page is the default) and by the Product Owner's #2011 decisions: one page pause control or scene overlays, document-order stagger,
per-keyframe curves, remeasurement after resize and safe nesting refusal supersede the original control layout.

## 1. Goal, reference, deliberate differences

A build-out shows motion that keeps running without a keyframe, a style or an animation call of its own, and the starter guarantees the accessibility and performance behaviour instead of recommending it. Reference: Material 3 and Carbon give tokens for transitions and leave loops to the product; WordPress with Elementor allows any loop per widget, free CSS and Lottie, without budget or pause; Apple's product pages, the model of skill `webdesign`, give each animated module a pause button.

Differences, on purpose: (a) six closed kinds instead of free keyframes or a library; (b) the values are not design tokens: the choreography of a drawing is artwork like its coordinates and lives in a typed score beside it, while the limits are constants of the starter; (c) pause, reduced motion and the off-screen stop are built in; (d) editors never choose motion; (e) public website only.

## 2. The contract

**Core decision.** One core component, `bx-motion` (`frontend/libs/core/components/motion/`), is the only thing that may move an element continuously. It plays a typed score through the Web Animations API, as `bx-image-carousel` does for its fade. No stylesheet, token or generated file carries continuous motion, so R-93-10, R-93-12, the token pipeline and the policy stay as they are. Rejected: keyframes from `motion.loops` in the token file (the build-out's draft); it opens schema, emitters, `resolveTokens` and the admin export, makes the token file free CSS, and cannot compute a ticker, a sequence or a path.

**Markup.** The score is a constant beside the component, for example `motionScore({ orbit: { kind: 'rotate', period: 36 }, segment: { kind: 'pulse', period: 9, peak: { scale: 1.05 }, stagger: 'even' } })`. `<bx-motion [score]="score" [label]="...">` wraps one moving group. A mover carries `bxMotionPart="<score entry>"`; parts of one name are a series in document order (the stagger order). Lines of a sequence carry `bxMotionStep="<group number>"`, a path that parts travel along carries `bxMotionPath="<name>"`. The stylesheet describes the still frame only. **To prepare today**: one plain wrapper element per moving group and the three attributes as static attributes, which do nothing yet. At adoption the wrapper's tag becomes `bx-motion` and the score is bound; no structure changes.

**Kinds.** Common parameters: `period` (seconds of the whole cycle, 1 to 240), `direction`, `curve` (the token curves, and `step` for opacity), `stagger` (`none`, `even`, `scatter` = a fixed spread that looks random, or seconds), `offset` (seconds).

Stagger, offset and curve requirements are identified in section 3. Build-outs that compensated for
reverse stagger with `stagger: period - step` remove that compensation and use the intended step.

| Kind | Motion and own parameters | Still frame | Rows of the list, simplified where noted |
|---|---|---|---|
| `rotate` | turns around its centre or the origin of its SVG group; `origin` | as drawn | 1a, 1b, 4a, 6d |
| `pulse` | from the authored frame to a peak frame and back; `peak` (`scale` 0.5 to 1.25, `opacity`, `x`, `y`), `share` (moving part of the cycle), `attack`, `shape` (`wave`, or `ramp` that ends at the peak) | as authored | 1c (scale only; a highlight overlay replaces shadow and brightness), 1d, 1e, 3b (caret as an element), 4b (one peak), 4e (`ramp`), 4f, 4g, 6a (panels grouped: 4 parts per drawing, not 26), 6b |
| `ticker` | a row runs to the inline start without a seam, the component makes the duplicate; `speed` in px per second instead of `period` | row at its start, scrollable | 2 (speed instead of 80 s, so seven languages read at one pace) |
| `sequence` | the lines of group 1 appear in turn, hold and leave, then group 2; `rise` | all groups complete (implementation correction: complete-content contract) | 3a (phases computed; `scatter` replaces eight hand-set delays) |
| `hop` | a dot goes round a centre in stops and jumps between them on a sampled arc; `stops`, `height`, `share`, `squash` | first stop | 4c, 4d (one part per dot, fixed squash) |
| `travel` | a part follows an SVG path, optionally rests at named points and fades at both ends. Use `along`, `fade` and optional `dwell` | at the path start | 5 (path sampled into translate keyframes, no `offset-path`) |

### Hop and travel timing (#2113)

Each hop takes one of `stops` equal intervals. The dot recovers from `squash` at the stop and flies for the last `share` of the interval. During flight, progress `t` runs from 0 to 1. The angle advances uniformly and the radius is `height × (1 + t × (1 − t))`. The outward lift slows to zero at the original midpoint radius of `1.25 × height`. The dot compresses again on descent. Sixteen straight segments per flight replace the two chords through the apex. The last landing returns to the authored position.

The style guide uses this eight second journey. The dot reaches the crest after three seconds, rests for two and travels for three more.

```ts
motionScore({
  travel: {
    kind: 'travel',
    period: 8,
    along: 'route',
    fade: 0.1,
    dwell: [{ name: 'crest', at: 0.5, share: 0.25 }],
  },
});
```

List up to 24 uniquely named points in strictly increasing order of `at`, the fraction of SVG path length from 0 to 1. Each positive `share` reserves that fraction of the full period. Together they must leave time to move. The remaining time follows distance. Fade also follows distance, so opacity holds during a rest. Set `fade: 0` for visible rests at the endpoints.

Travel keeps 60 equal steps. Playback and resize measurement sample each extra rest position exactly, even between steps. No example needs finer sampling elsewhere, so there is no density setting. Without rests the original 61 frames remain. The browser interpolates the prepared frames.

Row 6c (marching dashes) stays static: `stroke-dashoffset` repaints 19 lines every frame. No row stays an animated SVG file: an image cannot be paused, stopped off screen or budgeted.

**Budgets** (constants in `motion-score.ts`; `motionScore()` throws beyond them): cycles 1 to 240 s; 64 parts and 400 nodes per scene; 96 moving parts in view at once (further scenes wait still); scenes only in lazily loaded blocks and pages; the runtime is one lazy chunk of at most 12 kB, never initial; the style budget of 4 and 8 kB per component stays, and motion adds no CSS.

**A build-out never** writes `@keyframes`, `animation`, `element.animate()`, a timer or frame loop, or SMIL; adds an animation library, Lottie, a canvas or an animated image; ties motion to scrolling; moves header, navigation, forms, admin or e-mails; hides the pause button; puts information only into a later sequence group.

## 3. Rules built in

| Rule | How `bx-motion` builds it in |
|---|---|
| Reduced motion, no JavaScript, SSR | The authored frame is the still frame and holds the complete content: no animation is created, no button rendered. Motion and its button arrive together in the browser; a change of the setting acts at once |
| Pause (WCAG 2.2.2) | One quiet sign for all scenes of the page, a sign placed by the page, or a control of the scene's own follow R-MOTION-01 through R-MOTION-09 and R-MOTION-24 through R-MOTION-27 below. Every control is a `bx-motion-sign` with `aria-pressed` and "Pause animations" in seven languages. One press pauses all scenes for the whole visit |
| Off screen, hidden tab | `IntersectionObserver` and `visibilitychange` pause and resume; one clock per scene keeps the parts in step |
| No layout shift, no flashing | The sign of the page lies over the lower end corner of a scene and takes no room. A scene with `control="strip"` reserves its strip before playback starts; CSS removes the strip for reduced motion, forced colours and print. The kinds emit `transform` and `opacity` keyframes only, a score cannot name a property; no cycle is under 1 s, so nothing changes more than once a second (WCAG 2.3.1 allows three) |
| Text stays text | Hidden lines use opacity, so assistive technology and translation receive every line; the ticker's duplicate is made in the browser with `aria-hidden` and `inert`; no live region. `decorative` hides a scene from assistive technology and is refused when it holds text |
| Forced colours, contrast, print | In forced colours and print, the still frame shows and no button is rendered: there is nothing to pause. Parts take role colours, so contrast themes apply |

### Individually verifiable amendments (#2011)

Each row is one MUST requirement and its matching acceptance criterion. Jest paths below are under
`frontend/libs/core/components/`; browser checks are in `frontend/e2e/public/styleguide-motion.spec.ts`
and use `frontend/e2e/helpers/motion.ts` where named. Browser criteria require a running stack.

| Requirement | Acceptance criterion and method |
|---|---|
| **R-MOTION-01** A mounted page pause control MUST replace scene controls. | **AK-MOTION-01**, Jest `motion/motion.spec.ts`: one page control, including when declared after scenes. |
| **R-MOTION-02** Scenes with a mounted page control MUST reserve no control strip. | **AK-MOTION-02**, same Jest case: no `.control-strip`. |
| **R-MOTION-03** The page or project template MUST load its page control with its scenes through the same lazy/deferred path. | **AK-MOTION-03**, bundle verification: `tools/public-initial-check.mjs` refuses initial motion sources; inspect the page import path. |
| **R-MOTION-04** The public shell MUST add no page pause control of its own. | **AK-MOTION-04**, source verification: inspect `core/templates/public-shell` and the page-owned style guide control. |
| **R-MOTION-05** Without a page control, a scene with `control="strip"` MUST reserve its bottom-end strip from the authored first paint, independently of playback readiness. CSS MUST remove it for reduced motion, forced colours and print. | **AK-MOTION-05**, Jest `motion/motion.spec.ts`: strip case; browser startup case of a scene with a strip: unchanged dimensions and zero layout shift. |
| **R-MOTION-06** An overlay control MUST occupy its scene box without a reserved strip; while shown it keeps a minimum control-sized box even if the artwork collapses. | **AK-MOTION-06**, Jest overlay case; browser layout review at 390, 1024 and 1440 px, keeping the control corner clear of meaningful content. |
| **R-MOTION-07** An overlay control MUST remain clickable on a decorative backdrop with `pointer-events: none`. | **AK-MOTION-07**, Jest overlay click pauses playback; browser pointer review of the decorative scene. |
| **R-MOTION-08** A `control="none"` scene without a mounted page control MUST remain authored and still in every build. | **AK-MOTION-08**, Jest uncontrolled-scene cases with development mode true and false: no animation or button. |
| **R-MOTION-09** A missing page control for `control="none"` MUST produce a development diagnostic. | **AK-MOTION-09**, same Jest cases: Angular error handler called only in development. |
| **R-MOTION-10** Numeric stagger MUST delay successive parts in document order. | **AK-MOTION-10**, Jest `motion/motion-kinds.spec.ts`: positive document-order delays. |
| **R-MOTION-11** `stagger: 'even'` MUST spread starts forwards over the period. | **AK-MOTION-11**, same Jest stagger cases: increasing delays. |
| **R-MOTION-12** An explicit offset MUST advance the entry by its seconds independently of stagger. | **AK-MOTION-12**, same Jest offset-with-stagger case: delay equals stagger minus offset. |
| **R-MOTION-13** A curve MUST apply between individual keyframes. | **AK-MOTION-13**, Jest `motion/motion.spec.ts`: each opacity keyframe uses step easing, iteration easing stays linear. |
| **R-MOTION-14** Geometry notifications MUST be batched at most once per animation frame. | **AK-MOTION-14**, Jest part-reveal case: repeated notifications schedule one measurement frame. |
| **R-MOTION-15** A changed measured origin MUST be remeasured after resize. | **AK-MOTION-15**, Jest SVG-origin resize case: replacement keyframes contain the new centre. |
| **R-MOTION-16** Revealing a hidden scene MUST remeasure its entries. | **AK-MOTION-16**, Jest scene re-entry case; browser closed-details/hidden-view contract case. |
| **R-MOTION-17** Revealing a hidden part within a visible scene MUST remeasure that part without resize or scroll. | **AK-MOTION-17**, Jest part-reveal case and browser part-reveal case: origin updates while scene stays visible. |
| **R-MOTION-18** Measurable entries whose geometry is unchanged MUST retain their animations unless resuming after becoming zero-sized. | **AK-MOTION-18**, Jest SVG-origin, ticker and unchanged scene re-entry cases: no cancellation or replacement. |
| **R-MOTION-19** A rebuilt entry MUST preserve its playback time and paused/running state. A zero-sized entry MUST pause without rebuilding or failing, then rebuild on reveal. | **AK-MOTION-19**, Jest SVG-origin, ticker resize, hidden-startup and running ticker hide/reveal cases; browser ticker hide/reveal case. |
| **R-MOTION-20** Nested movers MUST retain the authored frame without throwing during SSR or production rendering. | **AK-MOTION-20**, Jest server/browser nested-parts cases: handler receives error and content remains authored. |
| **R-MOTION-21** The unit validator MUST throw for nested movers. | **AK-MOTION-21**, same Jest cases call `motionParts()` directly and assert its error. |
| **R-MOTION-22** The browser helper MUST require at least one attached scene before filtering rendered scenes. | **AK-MOTION-22**, browser missing-scenes case rejects; attachment assertion waits for delayed mounting. |
| **R-MOTION-23** The browser helper MUST skip attached, unrendered scenes. | **AK-MOTION-23**, browser closed-details/hidden-view case; repeat after showing scenes. |
| **R-MOTION-24** Without a placed page control, exactly one of the scenes that ask for no control of their own MUST show the sign of the page: the first one on the screen, and it keeps the sign while it is on the screen or has the focus (#2616). | **AK-MOTION-24**, Jest `motion/motion.spec.ts`: hand-over case; browser options case. |
| **R-MOTION-25** The quiet sign MUST be the default, draw no box at rest, offer a target of 44 px and be drawn in two colours with a contrast of at least 3:1 to each other, so it stands out on every ground. | **AK-MOTION-25**, contrast pair `on-surface-variant` on `surface` (4.5:1) in the token report; browser options case: transparent ground and size. |
| **R-MOTION-26** `look="boxed"` MUST keep the framed button for scenes and for the page control. | **AK-MOTION-26**, Jest strip case and `motion-pause/motion-pause.spec.ts`. |
| **R-MOTION-27** A pause MUST last for the whole visit, in memory only. Scenes that come onto the page later MUST stay still and offer the sign to resume. | **AK-MOTION-27**, Jest cases on the whole visit and on resuming. |

Composing kinds remains a later feature.

## 4. Tests that refuse motion without these

- **Stylelint and ESLint**: `at-rule-disallowed-list: ["keyframes"]` for component stylesheets beside the existing declaration ban; no `.animate(` outside `libs/core/components/motion/` (the carousel fade is the one named exception); in `libs/project/**` also no `requestAnimationFrame`, `setInterval` or animation package; the template rule `basic/no-smil` refuses SMIL elements and `marquee`; `tools/public-initial-check.mjs` refuses motion sources in the initial chunk.
- **Jest** (`motion-score.spec.ts`, `motion-kinds.spec.ts`, `motion.spec.ts`): every kind emits only `transform` and `opacity`, every limit throws, each row of section 3 has its case. `motionScore()` runs at module load, so a build-out's spec fails on a bad score.
- **E2E helper** `expectMotionContract(page)` (`e2e/helpers/motion.ts`), for the style guide and build-out specs: every endless entry of `document.getAnimations()` belongs to a `bx-motion`; text is complete with JavaScript off; nothing runs under reduced motion; Tab and Space pause everything; a scene scrolled away is paused; layout shift is 0. Unrendered scenes (closed details or hidden slider views) are skipped; call the helper again after showing them.

## 5. Policy, token pipeline, generated CSS, upgrade

- **CSP.** The Web Animations API writes no `<style>` element or `style` attribute and needs no nonce; the carousel runs the same call under the policy today.
- **Token pipeline and generated CSS.** Untouched and byte-identical, with or without scenes: schema, `tokens.default.json`, emitters, `resolveTokens`, admin export. Curves come from the existing `--bx-ease-*` variables; `motion.duration.*` keeps its 200 ms cap.
- **Upgrade without motion.** No token key, no generated file, no global rule; `bx-motion` is in no chunk of a site that does not import it. **Implementation correction:** pause/play paths use the existing scene-scoped `BRAND_CONFIG` icon mechanism, so their bytes are lazy too. Each language receives one pause text; the public initial JavaScript and CSS do not grow.

## 6. The six needs

1. **Lifecycle wheel**: block with inline SVG; `rotate` on aura and orbits, staggered `pulse` on segments and tags.
2. **LED ticker**: block; `ticker` on a list of sayings written once; the LED look is static styling.
3. **Eight screens**: block; each screen a `sequence` of two groups of three translated lines and a `pulse` caret.
4. **Closing band**: component in `pageFrame.closing.component` with inline SVG; `rotate`, `pulse`, `hop`.
5. **Data packets**: inline SVG in the technology block; twelve `travel` parts on six `bxMotionPath` paths.
6. **Floating scenes**: illustration components with inline SVG; `pulse` on grouped panels and dots.

## 7. Style guide entry

`/:lang/styleguide/components/media#motion`, linked from the Basics motion table: "When to use" (the one idea of a section, never chrome); drawings of the pause sign in both looks on the page, on a colour and on a picture; one small scene per kind from token colours, running, beside its still frame, in light and dark; the score as collapsible code; the limits rendered from `motion-score.ts`; a stress scene of 64 parts. The control-options tabs demonstrate two scenes that share the sign of the page, two explicit `control="none"` scenes with a placed page control, an overlay, a decorative `pointer-events: none` backdrop with a clickable overlay, and a four-part staggered series with a framed button in a strip. Each option has translated use guidance and code. Selecting a scene-control option unmounts the page control so the actual scene controls can be demonstrated. The framed look is the secondary icon button on a surface backing: the outline/surface contrast pair is at least 3:1 in both schemes. The quiet look brings its own outline in the surface colour; pointing at it or the focus puts it on a disc in the surface colour, against which the focus ring is checked.

## 8. One pull request

Historical #1958 delivery notes below predate #2011. The control layout and all-scenes-button wording in
sections 8–10 are superseded by sections 2–4 above; #2011 keeps the default strip only without a page control.

**Implementation correction (#1958, round 1).** This package includes all six kinds, including `hop`, pulse `ramp` and `travel`; the four-kind release fallback below is superseded by the assignment. DOM-dependent limits (part/node counts and the ticker's measured period) are checked at scene admission, not by the module-level score. The pause control occupies a reserved bottom-end strip below content. The carousel's jsdom specs currently skip WAAPI when `animate` is absent; the motion specs install a cancellable fake, reusing the existing intersection-observer test helper. The scene uses one shared observer and the WAAPI document timeline. Every sequence group remains authored text in still states, including without JavaScript; the hidden-dialogue question below is superseded by the complete-content contract. A one-second cycle alone does not prove a flash threshold; the kinds use transform and opacity only, and real artwork still needs the browser accessibility review.

1. Score and kinds: `motion/motion-score.ts`, `motion-kinds.ts`, two specs (540 lines).
2. Scene: `motion/motion.ts`, `.html`, `.scss`, `motion-part.ts`, `motion-state.ts`, spec, two icons, `core.json` (600).
3. Guards: `.stylelintrc.json`, `eslint.config.mjs`, `tools/public-initial-check.mjs`, their tool tests (110).
4. E2E: `e2e/helpers/motion.ts`, `e2e/public/styleguide-motion.spec.ts` (140).
5. Style guide: `pages-default/styleguide/motion/*`, `styleguide-pages.ts`, `styleguide.json` (280).
6. Documents: section 9, `CHANGELOG`, a line in skills `webdesign`, `frontend` and `design/ui-checklist.md` (70).

About 1,750 lines, 13 story points, one developer, one review. **Minimum for v3.5.0:** all steps with four kinds (`rotate`, `pulse`, `ticker`, `sequence`), about 1,500 lines: 15 of the 20 rows, that is wheel, ticker, screens, floating scenes and the band without its dots. `hop`, `ramp` and `travel` (rows 4c to 4e and 5, about 250 lines) follow in the next release; until then those parts stand still.

Risks: two days for 1,500 lines with review; jsdom has no `animate` and E2E does not run per pull request, so one run of `styleguide-motion.spec.ts` on the native stack precedes the merge; WebKit and phone performance are not verified; six pause buttons change the approved picture.

## 9. Wording changes

**`design/principles.md`, principle 5** (a build-out path: the build-out adopts the text itself). New rule:

> **Rule.** Motion explains, welcomes or illustrates, nothing else. State changes (hover, focus, open, close) take `motion.duration.fast` or `motion.duration.base`, at most 200 ms. The greeting name appears once, with a letter reveal of `motion.duration.reveal` (500 ms). Motion that keeps running illustrates the one idea of its section and exists only inside a `bx-motion` scene: from the fixed kinds, with a pause button, still while it is off screen, never in the admin area or in e-mails. With `prefers-reduced-motion` all of this is off and the still frame is shown at once.

The example ends with "; a wheel turns slowly inside a `bx-motion` scene and stands as drawn under reduced motion." The counterexample gains "a keyframe animation in a component stylesheet, a loop without a pause button," before "or an animation that keeps running".

**`plan/90-reference/93-design-system.md`.** In "Principles" replace "motion with purpose, up to 200 ms for state changes and 500 ms for the one-time letter reveal" with "motion with purpose, up to 200 ms for state changes, 500 ms for the one-time letter reveal, and continuous motion only inside a `bx-motion` scene (R-93-30 to R-93-32)". Append to R-93-12: "`at-rule-disallowed-list` refuses `@keyframes` in the same files." In R-93-23 add after the media entry: "continuous motion (`bx-motion`, every kind running and still)". New section after "Styling rule":

> ## Continuous motion (#1958)
>
> - **R-93-30** Motion that keeps running exists only inside the core component `bx-motion` on the public website; the admin area and e-mails have none, and of the starter's own pages only the style guide shows it (R-21-40 stays). A scene is declared by a typed score (`motionScore()`); its moving elements carry `bxMotionPart`. No stylesheet, token or generated file carries continuous motion (R-93-10 and R-93-12 are unchanged).
> - **R-93-31** The kinds are closed: `rotate`, `pulse`, `ticker`, `sequence`, `hop`, `travel`. They produce only `transform` and `opacity` keyframes through the Web Animations API. A cycle lasts 1 to 240 s, a scene has at most 64 parts and 400 nodes, a view at most 96 moving parts; `motionScore()` throws on anything else.
> - **R-93-32** Built in, with no option to switch it off: the server, a browser without JavaScript, `prefers-reduced-motion`, forced colours and print show the still frame with complete content; every running scene has a pause button (keyboard, `aria-pressed`, seven languages) that pauses all scenes of the page in place for the page visit; scenes pause off screen and in a hidden tab; a ticker's duplicate is `aria-hidden` and `inert`; a decorative scene holds no text. Stylelint, ESLint, `motion.spec.ts`, `e2e/helpers/motion.ts` and `public-initial-check.mjs` enforce these rules.

**`plan/90-reference/91-product.md`, R-91-60.** Replace "motion limited to a one-time letter reveal (500 ms) and state changes up to 200 ms" with "motion limited to a one-time letter reveal (500 ms), state changes up to 200 ms and continuous motion inside `bx-motion` scenes (R-93-30)".

**`docs/extension-points.md`.** Table row: "| Continuous motion (wheel, ticker, loops) | a `bx-motion` scene with its score in `frontend/libs/project/blocks/` or `pages/` |". In "Block types", after "no inline style, no `[innerHTML]`": ", no animation of its own (see Continuous motion)". Append to the CSP section: "Continuous motion needs no exception: `bx-motion` animates through the Web Animations API, which writes no style element and no style attribute." New section before the CSP section:

> ## Continuous motion (R-93-30, #1958)
>
> Motion that keeps running is a `bx-motion` scene (`@basic/components`) in a lazily loaded block or page; lint and specs refuse every other way. Write the still frame first, with the complete content. Then wrap the group in `<bx-motion [score]="score" [label]="...">` (`decorative` for a drawing without text) and mark each mover with `bxMotionPart="<entry>"` (lines of a sequence with `bxMotionStep="<group>"`, travel paths with `bxMotionPath="<name>"`). The score is a constant beside the component: `motionScore({ <entry>: { kind, period, ... } })`. Kinds, parameters and limits: `/en/styleguide/components/media#motion`. Pause button, reduced motion, the off-screen stop and the still frame cannot be configured. Test with `expectMotionContract(page)` from `../../../e2e/helpers/motion`.

## 10. Questions for the stakeholder

1. **Six pause buttons** on the start page, one per moving group. Recommendation: yes, small and quiet.
2. **First version without hopping dots and packets** (next release). Recommendation: yes.
3. **Simplified rows**: segments without shadow peak, static dashes. Recommendation: accept.
4. **Dialogue B** stays hidden under reduced motion or without JavaScript. Recommendation: accept.
