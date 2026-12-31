# MCR Design Basics

## Token contract

`frontend/styles/foundation/tokens.css` contains spacing, radii, fonts and shadow structure. `themes.css` defines the same semantic color roles for `[data-theme="light"]` and `[data-theme="dark"]`: canvas, navigation, surface, raised surface, field, border, text, muted text, accent/on accent as well as success, warning, danger and info, including surfaces and borders.

Color literals may appear exclusively in `themes.css`. Feature containers must not override these roles. The current MCR uses semantic roles of its own; according to `PROMPT_FRONTEND.md`, the public app requires actual M3 roles and Angular Material. This is to be kept in mind for a later framework decision, not to be passed off as M3 conformance already implemented.

Spacing: 4/8/12/16/20/24 px as `--space-1` to `--space-6`; radii: small/control/medium/panel. Components use roles instead of a palette of their own. Component media rules stay with their component. Fixed media query breakpoints are CSS literals, since custom properties offer no portable variable substitution there.

## Global theme

`scripts/theme.js` manages display state only. Without a stored choice, the system setting applies. A choice applies to all views/dialogs and stays stored locally. If local storage is not accessible, toggling within the page remains possible. A route change must neither hide the toggle nor overwrite the state.

## Layout and interaction

The shared shell owns navigation, header and theme toggle. Content fragments live under `blocks/`; only `index.html` is a complete entry point. Grids use shrinkable columns and are stacked when space is tight. Dialogs may scroll within the viewport. Status is always shown in text and color. Visible focus and reduced motion are handled centrally.

The existing character-based iconography of the click draft is not yet a production-ready icon library. Its selection, complete typography roles and a systematic contrast/assistive-technology check remain acceptance work of the live implementation, not a claimed delivery state.
