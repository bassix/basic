import { TestBed } from '@angular/core/testing';
import { type OperatorDeveloper, maskContact } from '@basic/api';

import { find } from '../../../testing/dom';
import { settle } from '../../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../../testing/texts';

import { DeveloperImprint } from './developer-imprint';

const DEVELOPER: OperatorDeveloper = {
  company: 'Agency',
  street: 'Studio street 1',
  postalCode: '10115',
  city: 'Berlin',
  countryCode: 'DE',
  phone: maskContact('phone', '030 5550142'),
  email: maskContact('email', 'credit@example.org'),
  url: 'https://agency.example.org/',
};

async function render(developer: OperatorDeveloper = DEVELOPER): Promise<HTMLElement> {
  TestBed.configureTestingModule({ providers: [provideCoreTexts()] });
  await useLanguage('de');
  const fixture = TestBed.createComponent(DeveloperImprint);
  fixture.componentRef.setInput('developer', developer);
  await settle(fixture);
  await settle(fixture);
  return fixture.nativeElement as HTMLElement;
}

it('decodes masked contacts after hydration, with country-aware links and accessible names', async () => {
  const root = await render();
  expect(find(root, 'h2').textContent).toBe('Website-Entwicklung und Agentur');
  expect(root.textContent).toContain('Deutschland');
  expect(find(root, '.first-contact').textContent?.replace(/\s+/g, ' ').trim()).toBe(
    'Tel.: 030 5550142',
  );
  expect(find(root, 'a[href="tel:+49305550142"]').getAttribute('aria-label')).toContain(
    '030 5550142',
  );
  expect(find(root, 'a[href="mailto:credit@example.org"]').getAttribute('aria-label')).toContain(
    'credit@example.org',
  );
  const website = find(root, 'a[href="https://agency.example.org/"]');
  expect(website.textContent).toBe('agency.example.org');
  expect(website.getAttribute('rel')).toBe('noopener noreferrer');
  expect(website.getAttribute('target')).toBeNull();
});

it('renders no contact values or links on the server', async () => {
  const server = globalThis as { ngServerMode?: boolean };
  server.ngServerMode = true;
  try {
    const root = await render();
    expect(root.innerHTML).not.toMatch(/credit@example|mailto:|tel:|5550142/);
    expect(root.querySelector('noscript')).toBeNull();
    expect(root.textContent).toContain('Agency');
  } finally {
    delete server.ngServerMode;
  }
});

it('keeps company-only sections minimal and omits malformed masked contacts', async () => {
  const root = await render({
    ...DEVELOPER,
    street: null,
    postalCode: null,
    city: null,
    countryCode: null,
    phone: { kind: 'phone', parts: ['%%%'] },
    email: null,
    url: null,
  });
  expect(Array.from(root.querySelectorAll('address p')).map(p => p.textContent.trim())).toEqual([
    'Agency',
  ]);
  expect(root.querySelector('a')).toBeNull();
});
