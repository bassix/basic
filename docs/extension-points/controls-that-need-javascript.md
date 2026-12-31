# Controls that need JavaScript

Use `[needsJavaScript]="true"` on `bx-button` for an action whose click handler is its only behaviour.
It is hidden when scripting is disabled. A normal button, including a form submit button, keeps its existing
behaviour and presentation. Custom project controls can use the shared `bx-needs-js` class; put a readable
replacement beside them with `bx-no-js` when needed. The public and admin global styles own these classes.

The pattern uses the CSS `scripting` media feature, evaluated before the first paint. It adds no inline script,
hydration marker or content-security-policy exception. With scripting enabled the controls occupy their normal
space from the server render onward. When scripting is disabled, `bx-tabs` hides its tab controls and shows every
panel in order under its own label. Browsers must support the `scripting` media feature for this fallback.
Blocking a script download while leaving scripting enabled does not select the fallback.

`bx-tab` accepts an optional `badge` string or number, including zero. It appears in a circle before the label;
the accessible name is the label followed by the badge. `bx-tabs` accepts `variant="pill"` for round tabs in one
horizontally scrolling row on narrow screens. Clipped edges fade, and selecting a tab brings it fully into view
without moving the surrounding page. Omitting both options retains the default tab presentation.
The existing Navigation style-guide page demonstrates both presentations.
