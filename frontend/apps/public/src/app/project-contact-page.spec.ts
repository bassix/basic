import { ChangeDetectionStrategy, Component, inject, type Provider } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, type Routes } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { publicModuleActive, PublicModuleState } from '@basic/api';
import {
  CONTACT_FORM_FIELDS,
  CONTACT_TEXTS,
  contactRoutes,
  resolveContactTexts,
} from '@basic/contexts/contact';
import { localizedRoutes } from '@basic/contexts/website';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { of } from 'rxjs';

import { settle } from '../../../../libs/core/testing/settle';
import { provideCoreTexts, useLanguage } from '../../../../libs/core/testing/texts';

import { localeResolver } from './i18n/locale-resolver';

// What a build-out writes when it keeps a contact page of its own (issue 2599): only published entries are imported.
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe],
  template: `<h1>{{ 'contact.page.title' | transloco }}</h1>
    <p>{{ 'contact.summary.print' | transloco }}</p>
    @for (field of fields; track field.name) {
      <span>{{ field.name }}</span>
    }`,
})
class OwnContactPage {
  protected readonly fields = inject(CONTACT_FORM_FIELDS);
}

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe],
  providers: [CONTACT_TEXTS],
  template: `<h2>{{ 'contact.page.write' | transloco }}</h2>`,
})
class OwnContactBox {}

const field = (name: string): Provider => ({
  provide: CONTACT_FORM_FIELDS,
  useValue: [{ name, labelKey: `project.${name}` }],
});

const ownRoutes: Routes = localizedRoutes('contact', {
  canMatch: [publicModuleActive('contact')],
  providers: [field('company')],
  resolve: { contactTexts: resolveContactTexts },
  component: OwnContactPage,
});

describe('contact texts in the pages of a build-out', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideCoreTexts(),
        {
          provide: PublicModuleState,
          useValue: { publicActive: () => of(true), publicState: () => of('active') },
        },
        provideRouter([
          {
            path: ':lang',
            resolve: { locale: localeResolver },
            children: [...ownRoutes, ...contactRoutes([field('starter-page')])],
          },
        ]),
      ],
    });
  });

  it.each([
    ['/en/contact', 'Contact', 'Print'],
    ['/de/kontakt', 'Kontakt', 'Drucken'],
  ])('shows them on the first render of an own page at %s', async (url, title, print) => {
    const harness = await RouterTestingHarness.create();

    await harness.navigateByUrl(url, OwnContactPage);

    const page = harness.routeNativeElement?.parentElement;
    expect(page?.querySelector('h1')?.textContent).toBe(title);
    expect(page?.querySelector('p')?.textContent).toBe(print);
  });

  // `contactProviders` of the project reach the starter's page only; the kept route brings its own.
  it('gives an own page the providers of its own route', async () => {
    const harness = await RouterTestingHarness.create();

    await harness.navigateByUrl('/de/kontakt', OwnContactPage);

    const fields = harness.routeNativeElement?.parentElement?.querySelectorAll('span') ?? [];
    expect(Array.from(fields, node => node.textContent)).toEqual(['company']);
  });

  it('keeps a text the project overrides', async () => {
    TestBed.inject(TranslocoService).setTranslation({ 'contact.page.title': 'Anfrage' }, 'de');
    const harness = await RouterTestingHarness.create();

    await harness.navigateByUrl('/de/kontakt', OwnContactPage);

    expect(harness.routeNativeElement?.parentElement?.querySelector('h1')?.textContent).toBe(
      'Anfrage',
    );
  });

  it('shows them in a component outside the contact routes', async () => {
    await useLanguage('de');
    const fixture = TestBed.createComponent(OwnContactBox);

    await settle(fixture);

    expect((fixture.nativeElement as HTMLElement).querySelector('h2')?.textContent).toBe(
      'Schreiben Sie uns',
    );
  });
});
