import { type Provider } from '@angular/core';
import {
  AuthApi,
  BlockTypesApi,
  ContentAdministrationApi,
  EditorPagesApi,
  HealthApi,
  LegalAdminApi,
  MailAccountApi,
  MailDeliverabilityApi,
  MeApi,
  MediaAdminApi,
  ModulesAdminApi,
  OperatorAdminApi,
  OutboxApi,
  PageAdministrationApi,
  SettingsAdminApi,
  SiteApi,
  UsersAdminApi,
} from '@basic/api';
import {
  FakeAuthApi,
  FakeContentAdministrationApi,
  FakeContentSiteApi,
  FakeEditorPagesApi,
  FakeHealthApi,
  FakeLegalAdminApi,
  FakeMailAccountApi,
  FakeMailDeliverabilityApi,
  FakeMeApi,
  FakeMediaAdminApi,
  FakeModulesAdminApi,
  FakeOperatorAdminApi,
  FakeOutboxApi,
  FakePageAdministrationApi,
  FakeSettingsAdminApi,
  FakeUsersAdminApi,
} from '@basic/api/fake';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { ContactRequestsApi } from '@basic/contexts/contact';
import { FakeContactRequestsApi } from '@basic/contexts/contact/api/fake';
import { CustomersApi, PeopleApi, RegistrationsApi } from '@basic/contexts/customers/api';
import {
  FakeCustomersApi,
  FakePeopleApi,
  FakeRegistrationsApi,
} from '@basic/contexts/customers/api/fake';
import {
  AdminCampaignRecipientsApi,
  CAMPAIGN_RECIPIENT_SESSION,
  CampaignRecipientsApi,
  NewsletterCampaignsApi,
  NewsletterListsApi,
  NewsletterSignupProtectionApi,
  NewsletterSubscribersApi,
} from '@basic/contexts/newsletter/api';
import {
  FakeNewsletterCampaignsApi,
  FakeNewsletterListsApi,
  FakeNewsletterSignupProtectionApi,
  FakeNewsletterSubscribersApi,
} from '@basic/contexts/newsletter/api/fake';
import { of } from 'rxjs';

/**
 * The `fake` configuration only (`ng serve admin -c fake`, angular.json `fileReplacements` of `api.providers.ts`): the
 * admin runs against in-memory fake APIs for UI work without a backend; nothing it saves reaches the website (R-32-23).
 * Fake sign-in with `fake-password`: `admin@example.com`, `contact@example.com` (contact service) or
 * `editorial@example.com`; `limited@example.com` answers 429.
 */
export const apiProviders: Provider[] = [
  { provide: CustomersApi, useClass: FakeCustomersApi },
  { provide: PeopleApi, useClass: FakePeopleApi },
  { provide: RegistrationsApi, useClass: FakeRegistrationsApi },
  { provide: ContentAdministrationApi, useClass: FakeContentAdministrationApi },
  { provide: EditorPagesApi, useClass: FakeEditorPagesApi },
  { provide: PageAdministrationApi, useClass: FakePageAdministrationApi },
  { provide: SiteApi, useClass: FakeContentSiteApi },
  {
    provide: BlockTypesApi,
    useValue: {
      get: () =>
        of({
          types: [
            {
              name: 'text',
              version: 1,
              project: false,
              fields: [{ name: 'text', kind: 'markdown', translated: true, required: true }],
            },
          ],
        }),
    },
  },
  { provide: CAMPAIGN_RECIPIENT_SESSION, useExisting: AdminSession },
  { provide: CampaignRecipientsApi, useClass: AdminCampaignRecipientsApi },
  { provide: OutboxApi, useClass: FakeOutboxApi },
  { provide: NewsletterCampaignsApi, useClass: FakeNewsletterCampaignsApi },
  { provide: NewsletterListsApi, useClass: FakeNewsletterListsApi },
  { provide: NewsletterSignupProtectionApi, useClass: FakeNewsletterSignupProtectionApi },
  { provide: NewsletterSubscribersApi, useClass: FakeNewsletterSubscribersApi },
  { provide: AuthApi, useClass: FakeAuthApi },
  { provide: ContactRequestsApi, useClass: FakeContactRequestsApi },
  { provide: SettingsAdminApi, useClass: FakeSettingsAdminApi },
  { provide: MailAccountApi, useClass: FakeMailAccountApi },
  { provide: MailDeliverabilityApi, useClass: FakeMailDeliverabilityApi },
  { provide: HealthApi, useClass: FakeHealthApi },
  { provide: LegalAdminApi, useClass: FakeLegalAdminApi },
  { provide: MediaAdminApi, useClass: FakeMediaAdminApi },
  { provide: MeApi, useClass: FakeMeApi },
  { provide: ModulesAdminApi, useClass: FakeModulesAdminApi },
  { provide: OperatorAdminApi, useClass: FakeOperatorAdminApi },
  { provide: UsersAdminApi, useClass: FakeUsersAdminApi },
];
