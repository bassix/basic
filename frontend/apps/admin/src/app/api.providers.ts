import { type Provider } from '@angular/core';
import {
  AuthApi,
  HealthApi,
  HttpAuthApi,
  HttpHealthApi,
  HttpLegalAdminApi,
  HttpMailAccountApi,
  HttpMailDeliverabilityApi,
  HttpMeApi,
  HttpMediaAdminApi,
  HttpModulesAdminApi,
  HttpOperatorAdminApi,
  HttpOutboxApi,
  HttpSettingsAdminApi,
  HttpUsersAdminApi,
  LegalAdminApi,
  MailAccountApi,
  MailDeliverabilityApi,
  MeApi,
  MediaAdminApi,
  ModulesAdminApi,
  OperatorAdminApi,
  OutboxApi,
  SettingsAdminApi,
  UsersAdminApi,
} from '@basic/api';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { ContactRequestsApi, HttpContactRequestsApi } from '@basic/contexts/contact';
import {
  AdminCampaignRecipientsApi,
  CAMPAIGN_RECIPIENT_SESSION,
  CampaignRecipientsApi,
  HttpNewsletterCampaignsApi,
  HttpNewsletterListsApi,
  HttpNewsletterSignupProtectionApi,
  HttpNewsletterSubscribersApi,
  NewsletterCampaignsApi,
  NewsletterListsApi,
  NewsletterSignupProtectionApi,
  NewsletterSubscribersApi,
} from '@basic/contexts/newsletter/api';

/**
 * The admin API implementations of the production and the development build (R-32-23): one line per API. The dev server
 * proxies `/api` to the backend of its stack, so an admin of a running stack changes what the website shows. Only
 * the `fake` configuration (`ng serve admin -c fake`, UI work without a backend) replaces this file with
 * `api.providers.fake.ts` (angular.json `fileReplacements`); the delivery check fails a production bundle with a fake.
 */
export const apiProviders: Provider[] = [
  { provide: CAMPAIGN_RECIPIENT_SESSION, useExisting: AdminSession },
  { provide: CampaignRecipientsApi, useClass: AdminCampaignRecipientsApi },
  { provide: OutboxApi, useClass: HttpOutboxApi },
  { provide: NewsletterCampaignsApi, useClass: HttpNewsletterCampaignsApi },
  { provide: NewsletterListsApi, useClass: HttpNewsletterListsApi },
  { provide: NewsletterSignupProtectionApi, useClass: HttpNewsletterSignupProtectionApi },
  { provide: NewsletterSubscribersApi, useClass: HttpNewsletterSubscribersApi },
  { provide: AuthApi, useClass: HttpAuthApi },
  { provide: ContactRequestsApi, useClass: HttpContactRequestsApi },
  { provide: SettingsAdminApi, useClass: HttpSettingsAdminApi },
  { provide: MailAccountApi, useClass: HttpMailAccountApi },
  { provide: MailDeliverabilityApi, useClass: HttpMailDeliverabilityApi },
  { provide: HealthApi, useClass: HttpHealthApi },
  { provide: LegalAdminApi, useClass: HttpLegalAdminApi },
  { provide: MediaAdminApi, useClass: HttpMediaAdminApi },
  { provide: MeApi, useClass: HttpMeApi },
  { provide: ModulesAdminApi, useClass: HttpModulesAdminApi },
  { provide: OperatorAdminApi, useClass: HttpOperatorAdminApi },
  { provide: UsersAdminApi, useClass: HttpUsersAdminApi },
];
