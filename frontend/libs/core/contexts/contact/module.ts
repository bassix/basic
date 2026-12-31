import { type Provider } from '@angular/core';
import { type Routes } from '@angular/router';
import { publicModuleActive } from '@basic/api';
import { localizedRoutes } from '@basic/contexts/website';

import { resolveContactTexts } from './contact-texts';
import type { ContactPage } from './public/contact-page/contact-page';

export const loadContactPage = (): Promise<typeof ContactPage> =>
  import('./public/contact-page/contact-page').then(module => module.ContactPage);

export function contactRoutes(providers: Provider[]): Routes {
  return [
    ...localizedRoutes('contact', {
      providers,
      resolve: { contactTexts: resolveContactTexts },
      canMatch: [publicModuleActive('contact')],
      data: {
        seo: {
          titleKey: 'seo.contact.title',
          descriptionKey: 'seo.contact.description',
          siteNameSuffix: true,
        },
      },
      loadComponent: loadContactPage,
    }),
    // the page after a sent message (also the target of the no-JS adapter's redirect): not for search engines
    ...localizedRoutes('contact/thanks', {
      resolve: { contactTexts: resolveContactTexts },
      canMatch: [publicModuleActive('contact')],
      data: { seo: { titleKey: 'contact.thanks.title', indexable: false } },
      loadComponent: () =>
        import('./public/contact-thanks-page/contact-thanks-page').then(
          module => module.ContactThanksPage,
        ),
    }),
  ];
}
