# MCR design system

One entry point: `index.css`. No stylesheets per former mock and no second color palette for agent views.

| Layer | Responsibility | Examples |
| --- | --- | --- |
| `foundation/tokens.css` | shared spacing, radii, fonts and shadow structure | `--space-3`, `--radius-control` |
| `foundation/themes.css` | semantic color roles with an identical contract for light and dark | `--color-surface`, `--color-danger-surface`, `--color-on-accent` |
| `foundation/base.css` | element basics, typography, focus, reduced motion | body, headings, skip link |
| `layout/` | shared navigation and page shell | sidebar, header, theme toggle |
| `components/` | reusable UI building blocks | controls, status, panels, dialogs, data display |
| `patterns/` | domain compositions of the building blocks | monitoring, phases, events, agent work, learning loops |

This follows the principle of small foundations and components that are composed into domain patterns. It is not a built-in Predix package and claims no Predix compatibility.

## Rules for extensions

- Define color values exclusively in `themes.css`. Always add new semantic roles for **both** themes. No color schemes of their own in a feature container.
- Use buttons, panels, status and dialogs from `components/`; feature files add only variations or arrangement.
- Responsive rules belong to the respective building block, not to a global after-the-fact correction file.
- No IDs as styling hooks. IDs stay for routing, labels and controllers; CSS uses classes and elements.
- One document (`frontend/index.html`) as the application entry point. `blocks/*.html` are content fragments, not standalone pages.
- Theme is global UI state in `scripts/theme.js`, never the job of a feature controller. The choice stays stored locally; without a choice, the system setting applies. Toggling also works with blocked local storage.
- Check: both themes, all views, open dialogs, reload, and narrow and wide viewports. `node mcr/tools/check-design.mjs` checks the most important structure rules without a browser or extra packages.
