import { FAKE_ADMIN } from '@basic/api/fake';
import { ContactRequestsApi, HttpContactRequestsApi } from '@basic/contexts/contact';
import { HttpNewsletterListsApi, NewsletterListsApi } from '@basic/contexts/newsletter/api';

import { render, texts } from '../features/admin-dashboard/dashboard-testing';

afterEach(() => localStorage.clear());

it('shows Contact requests before Outbox and the Newsletter mail tile when both modules are active', async () => {
  const root = await render({ ...FAKE_ADMIN, modules: ['contact', 'newsletter'] }, 'en', [
    { provide: ContactRequestsApi, useClass: HttpContactRequestsApi },
    { provide: NewsletterListsApi, useClass: HttpNewsletterListsApi },
  ]);

  expect(texts(root, 'bx-contact-tile [role="heading"]')).toEqual(['Contact requests']);
  expect(texts(root, 'bx-newsletter-tile [role="heading"]')).toEqual(['E-mail']);
  expect(texts(root, '[aria-labelledby="dashboard-communication"] [role="heading"]')).toEqual([
    'Contact requests',
    'Outbox',
    'E-mail',
  ]);
});
