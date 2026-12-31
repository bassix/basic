import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { provideHttpClient } from '@angular/common/http';
import { type Provider, type Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  AuthApi,
  HealthApi,
  LegalAdminApi,
  HttpAuthApi,
  HttpHealthApi,
  HttpLegalAdminApi,
  HttpMeApi,
  HttpModulesAdminApi,
  HttpOperatorAdminApi,
  HttpUsersAdminApi,
  MeApi,
  ModulesAdminApi,
  OperatorAdminApi,
  UsersAdminApi,
  HttpSettingsAdminApi,
  SettingsAdminApi,
} from '@basic/api';
import {
  FakeAuthApi,
  FakeHealthApi,
  FakeLegalAdminApi,
  FakeMeApi,
  FakeModulesAdminApi,
  FakeOperatorAdminApi,
  FakeUsersAdminApi,
  FakeSettingsAdminApi,
} from '@basic/api/fake';
import { ContactRequestsApi, HttpContactRequestsApi } from '@basic/contexts/contact';
import { FakeContactRequestsApi } from '@basic/contexts/contact/api/fake';
import {
  HttpNewsletterCampaignsApi,
  HttpNewsletterListsApi,
  HttpNewsletterSignupProtectionApi,
  HttpNewsletterSubscribersApi,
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

import { apiProviders } from './api.providers';
import { apiProviders as fakeProviders } from './api.providers.fake';

const CONTRACTS: readonly [string, abstract new () => unknown, Type<unknown>, Type<unknown>][] = [
  ['AuthApi', AuthApi, HttpAuthApi, FakeAuthApi],
  ['ContactRequestsApi', ContactRequestsApi, HttpContactRequestsApi, FakeContactRequestsApi],
  ['HealthApi', HealthApi, HttpHealthApi, FakeHealthApi],
  ['LegalAdminApi', LegalAdminApi, HttpLegalAdminApi, FakeLegalAdminApi],
  ['MeApi', MeApi, HttpMeApi, FakeMeApi],
  ['ModulesAdminApi', ModulesAdminApi, HttpModulesAdminApi, FakeModulesAdminApi],
  [
    'NewsletterCampaignsApi',
    NewsletterCampaignsApi,
    HttpNewsletterCampaignsApi,
    FakeNewsletterCampaignsApi,
  ],
  ['NewsletterListsApi', NewsletterListsApi, HttpNewsletterListsApi, FakeNewsletterListsApi],
  [
    'NewsletterSignupProtectionApi',
    NewsletterSignupProtectionApi,
    HttpNewsletterSignupProtectionApi,
    FakeNewsletterSignupProtectionApi,
  ],
  [
    'NewsletterSubscribersApi',
    NewsletterSubscribersApi,
    HttpNewsletterSubscribersApi,
    FakeNewsletterSubscribersApi,
  ],
  ['OperatorAdminApi', OperatorAdminApi, HttpOperatorAdminApi, FakeOperatorAdminApi],
  ['UsersAdminApi', UsersAdminApi, HttpUsersAdminApi, FakeUsersAdminApi],
  ['SettingsAdminApi', SettingsAdminApi, HttpSettingsAdminApi, FakeSettingsAdminApi],
];

function resolve(providers: Provider[], contract: abstract new () => unknown): unknown {
  TestBed.configureTestingModule({ providers: [provideHttpClient(), providers] });

  return TestBed.inject(contract);
}

describe('admin API providers (R-32-23)', () => {
  it('replace the HTTP implementations in the fake configuration only, never in the development build (#423)', () => {
    const builds = (
      JSON.parse(readFileSync(join(__dirname, '..', '..', '..', '..', 'angular.json'), 'utf8')) as {
        projects: { admin: { architect: { build: { configurations: Record<string, object> } } } };
      }
    ).projects.admin.architect.build.configurations;
    const replacing = Object.entries(builds)
      .filter(([, config]) => 'fileReplacements' in config)
      .map(([name]) => name);

    expect(replacing).toEqual(['fake']);
  });

  it.each(CONTRACTS)(
    'give the production and the development build the HTTP implementation of %s',
    (_, contract, http) => {
      expect(resolve(apiProviders, contract)).toBeInstanceOf(http);
    },
  );

  it.each(CONTRACTS)('give only the fake configuration the fake %s', (_, contract, _http, fake) => {
    expect(resolve(fakeProviders, contract)).toBeInstanceOf(fake);
  });
});
