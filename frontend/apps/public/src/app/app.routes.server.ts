import { RenderMode, type ServerRoute } from '@angular/ssr';
import { definePageSlugs, localizedPages, pagePaths, TOPIC_SLUGS } from '@basic/i18n';
import { STYLEGUIDE_PAGES } from '@basic/pages-default/styleguide';
import { PROJECT_PAGE_SLUGS } from '@project/page-slugs';
import { STARTER_PRESENTATION } from '@project/site';

definePageSlugs(PROJECT_PAGE_SLUGS);

// Every localized address of every page, each once (`/de/impressum`, `/de/kontakt`, `/fr/contact/merci`, ...; issue
// 409, issue 423). The SSR server answers an address of another language with a 301 before Angular renders
// (server/slug-redirect.ts).
const topics = STARTER_PRESENTATION
  ? Object.values(TOPIC_SLUGS).flatMap(slugs => Object.values(slugs))
  : [];
const pageAddresses = [...new Set([...localizedPages().flatMap(pagePaths), ...topics])];

// The style guide: the overview and the page of each layer and component group.
const styleguidePaths = STYLEGUIDE_PAGES.map(({ path }) =>
  path === '' ? 'styleguide' : `styleguide/${path}`,
);

// All routes render on the server (R-12-12), no prerendering. The language segment is `:lang`; the start page, the
// style guide pages and every localized page address answer 200, everything else below it and
// every path without a language prefix is not found and answers 404. A legal page whose text the API does not have sets
// the 404 itself while it renders (`LegalPage`, RESPONSE_INIT), and so do the terms while they are switched off (their
// route guard, `termsSwitchedOn`). Pages with localized addresses come from the slug table; any other page of a
// project is listed here, before the `:lang/**` entry.
export const serverRoutes: ServerRoute[] = [
  { path: ':lang', renderMode: RenderMode.Server },
  ...styleguidePaths.map(path => ({
    path: `:lang/${path}`,
    renderMode: RenderMode.Server as const,
  })),
  ...pageAddresses.map(path => ({ path: `:lang/${path}`, renderMode: RenderMode.Server as const })),
  // the token pages of the newsletter mails (R-30-13, R-30-15): the token is a path segment, the same in every language
  ...['confirm', 'unsubscribe', 'preferences'].flatMap(page =>
    ['', '/:token'].map(suffix => ({
      path: `:lang/newsletter/${page}${suffix}`,
      renderMode: RenderMode.Server as const,
    })),
  ),
  { path: ':lang/**', renderMode: RenderMode.Server, status: 404 },
  { path: '**', renderMode: RenderMode.Server, status: 404 },
];
