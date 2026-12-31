import colors from '../../../../../../design/examples/categorical.json';
/** Representative source, loaded only with the Build-outs page. */
export const BUILD_OUT_CODE = {
  motion: `const score = motionScore({ wheel: { kind: 'rotate', period: 36, origin: [50, 50] } });
<bx-motion-pause />
<bx-motion control="none" [score]="score" [label]="label">
  <svg><g bxMotionPart="wheel">…</g></svg>
</bx-motion>
// sequence: bxMotionStep; travel: bxMotionPath="route"; ticker: bxMotionPart
// Every still frame contains the complete idea. The runtime loads lazily.`,
  palette: `// design/tokens.json: optional; the starter leaves categorical empty.
"categorical": ${JSON.stringify(colors.slice(0, 1))}
// tokens:build generates cat-1 and on-cat-1 for both schemes.
.category { @apply bg-cat-1 text-on-cat-1; }`,
  module: `// backend/config/project/modules.yaml
modules:
  project_services:
    context: Services
    actions: ['project.services.read']
    routes: ['/api/admin/project/services']
    privacy: none
// backend/config/project/permissions.yaml: profiles.admin: ['project.services.read']
// frontend/libs/project/admin/index.ts: name: 'services', layout: 'workspace'
loadComponent: () => import('./services/services-page/services-page').then(m => m.ServicesPage)
// frontend/libs/project/i18n/<lang>/admin.json: services.{name,purpose,facts,title}
// Initially off: routes return 404, permissions and menu entry are absent.`,
  consent: `// Settings › Content: enable Cookie notice; leave texts empty for the translated defaults.
// Consent-aware embed; before permission the title, provider and text link remain.
{ type: 'embed', shared: { url: 'https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ' },
  translations: { en: { title: 'A design system in practice' } } }
// CSP_FRAME_SRC must allow the provider. No iframe, poster or preconnection before consent.
// This guide substitutes a local preview; the Dev demo uses actual consent persistence.`,
  deferred: `@defer (on idle; hydrate on interaction) {
  <bx-tabs [label]="label">
    <bx-tab [label]="overview">…</bx-tab>
    <bx-tab [label]="details">…</bx-tab>
  </bx-tabs>
}
// Controls already exist in server HTML. Angular owns first-event replay.
// Client-only and self-starting blocks use the viewport exceptions in the contract.`,
  language: `// frontend/libs/project/site.ts
export const SITE_LOCALES = ['en'] as const;
export const SITE_DEFAULT_LOCALE = 'en';
// backend/config/project/services.yaml
parameters:
  app.locales: ['en']
  app.default_locale: 'en'
// content/project/legal/en/{legal-notice,privacy,terms}.md
// Keep hreflang="en" and hreflang="x-default". Admin keeps all seven languages.`,
} as const;
