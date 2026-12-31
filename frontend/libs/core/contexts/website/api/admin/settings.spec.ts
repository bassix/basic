import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import { firstValueFrom } from 'rxjs';

import { type ApiError } from '../../../../api/api-error';
import { FAKE_API_OPTIONS, FAKE_SETTINGS, FakeSettingsAdminApi } from '../../../../api/fake';

import {
  HttpSettingsAdminApi,
  SETTINGS_AREAS,
  SettingsAdminApi,
  SPAM_WORDS_MAX,
  spamWordProblem,
} from './settings';

function setup(implementation: typeof HttpSettingsAdminApi | typeof FakeSettingsAdminApi): {
  api: SettingsAdminApi;
  http: HttpTestingController;
} {
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: SettingsAdminApi, useClass: implementation },
      { provide: FAKE_API_OPTIONS, useValue: { delayMs: 0, failWith: null } },
    ],
  });

  return { api: TestBed.inject(SettingsAdminApi), http: TestBed.inject(HttpTestingController) };
}

async function refusal(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (error: unknown) {
    return error as ApiError;
  }

  throw new Error('the call was not refused');
}

describe('HttpSettingsAdminApi', () => {
  it('sends only the selected section to the page endpoint', async () => {
    const { api, http } = setup(HttpSettingsAdminApi);
    const change = { siteName: 'Updated' };
    const saved = firstValueFrom(api.patch('identity', 'website', change, FAKE_SETTINGS.identity));
    const request = http.expectOne({ method: 'PATCH', url: '/api/admin/settings/website' });
    expect(request.request.headers.get('Content-Type')).toBe('application/merge-patch+json');
    expect(request.request.body).toEqual(change);
    request.flush(change);
    await expect(saved).resolves.toEqual({ ...FAKE_SETTINGS.identity, ...change });
  });
  it.each(SETTINGS_AREAS)('reads and replaces /api/admin/settings/%s', async area => {
    const { api, http } = setup(HttpSettingsAdminApi);
    const read = firstValueFrom(api.get(area));

    http
      .expectOne({ method: 'GET', url: `/api/admin/settings/${area}` })
      .flush(FAKE_SETTINGS[area]);
    await expect(read).resolves.toEqual(FAKE_SETTINGS[area]);

    const saved = firstValueFrom(api.save(area, FAKE_SETTINGS[area]));
    const put = http.expectOne({ method: 'PUT', url: `/api/admin/settings/${area}` });

    expect(put.request.body).toEqual(FAKE_SETTINGS[area]);
    expect(put.request.headers.get('Content-Type')).toBe('application/json');
    put.flush(FAKE_SETTINGS[area]);
    await expect(saved).resolves.toEqual(FAKE_SETTINGS[area]);
  });

  it('keeps the dotted violation paths and confirmation rules of a 422', async () => {
    const { api, http } = setup(HttpSettingsAdminApi);
    const saved = refusal(firstValueFrom(api.save('identity', FAKE_SETTINGS.identity)));
    const violations = [
      { field: 'theme.seeds.primary', code: 'invalid' },
      { field: 'antispam.spamWords.2', code: 'too_long' },
      { field: 'confirmUsage', code: 'confirmation_required' },
      { field: 'confirmPrivacySignals', code: 'confirmation_required' },
    ];

    http
      .expectOne('/api/admin/settings/identity')
      .flush({ violations }, { status: 422, statusText: 'Unprocessable' });

    expect((await saved).violations).toEqual(violations);
  });
});

describe('FakeSettingsAdminApi', () => {
  it('supplies a privacy sample for every supported language', async () => {
    const { api } = setup(FakeSettingsAdminApi);
    const { usagePrivacy } = await firstValueFrom(api.get('security'));

    expect(Object.keys(usagePrivacy?.templates ?? {}).sort()).toEqual(
      [...SUPPORTED_LOCALES].sort(),
    );
    for (const text of Object.values(usagePrivacy?.templates ?? {})) {
      expect(text).toContain('400');
    }
    expect(usagePrivacy?.templates['en']).toContain('Privacy signals: respected.');
  });

  it('keeps stored usage and its privacy proposal when a security save omits usage', async () => {
    const { api } = setup(FakeSettingsAdminApi);
    const usage = { enabled: true, retentionDays: 125, respectPrivacySignals: false };
    const saved = await firstValueFrom(
      api.save('security', {
        ...FAKE_SETTINGS.security,
        usage,
        confirmUsage: true,
        confirmPrivacySignals: true,
      }),
    );
    const changed = {
      antispam: { ...FAKE_SETTINGS.security.antispam, challenge: 'all' as const },
    };

    expect(saved.usagePrivacy?.templates['en']).toContain('125 days.');
    expect(saved.usagePrivacy?.templates['en']).toContain('Privacy signals: not respected.');

    await expect(firstValueFrom(api.save('security', changed))).resolves.toMatchObject({
      ...changed,
      usage,
      usagePrivacy: saved.usagePrivacy,
    });
    await expect(firstValueFrom(api.get('security'))).resolves.toMatchObject({
      usage,
      usagePrivacy: saved.usagePrivacy,
    });
  });

  it('keeps what it accepted, per area', async () => {
    const { api } = setup(FakeSettingsAdminApi);
    const content = {
      ...FAKE_SETTINGS.content,
      comments: { defaultOpen: false, customersOnly: false, notifyOperator: false },
      legal: { ...FAKE_SETTINGS.content.legal, retentionDays: 90 },
    };

    await firstValueFrom(api.save('content', content));

    await expect(firstValueFrom(api.get('content'))).resolves.toEqual(content);
    await expect(firstValueFrom(api.get('identity'))).resolves.toEqual(FAKE_SETTINGS.identity);

    const { comments, ...olderContent } = content;
    await firstValueFrom(api.save('content', olderContent));
    expect((await firstValueFrom(api.get('content'))).comments).toEqual(comments);
  });

  it('refuses like the server: languages without the default, bad seeds, long words, zero budgets', async () => {
    const { api } = setup(FakeSettingsAdminApi);
    const identity = refusal(
      firstValueFrom(
        api.save('identity', {
          ...FAKE_SETTINGS.identity,
          locales: ['de'],
          theme: { seeds: { primary: 'red', secondary: null, tertiary: null }, fontPreset: null },
        }),
      ),
    );
    const security = refusal(
      firstValueFrom(
        api.save('security', {
          antispam: {
            challenge: 'all',
            spamWords: ['ok', 'x'.repeat(101)],
            budgets: { intakePerHour: 0, queueMax: 250, mailsPerHour: 25 },
          },
        }),
      ),
    );

    expect((await identity).violations).toEqual([
      { field: 'locales', code: 'invalid' },
      { field: 'theme.seeds.primary', code: 'invalid' },
    ]);
    expect((await security).violations).toEqual([
      { field: 'antispam.spamWords.1', code: 'too_long' },
      { field: 'antispam.budgets.intakePerHour', code: 'invalid' },
    ]);
  });
});

/** The same table is in `SpamWordRulesTest` (backend): one rule set in the UI, the fake and the API. */
describe('spam word rules', () => {
  const rules: [string, string, readonly string[], string | undefined][] = [
    ['fine', 'casino', ['bingo'], undefined],
    ['blank', '   ', [], 'required'],
    ['too long', 'x'.repeat(101), [], 'too_long'],
    ['100 letters', 'ä'.repeat(100), [], undefined],
    ['control character', 'a\u0007b', [], 'invalid'],
    ['same word', 'spam', ['spam'], 'duplicate'],
    ['other case', 'SPAM', ['spam'], 'duplicate'],
    ['padded', ' spam ', ['spam'], 'duplicate'],
    ['non-breaking space only', '\u00a0', [], undefined],
    ['unicode case', 'ÄPFEL', ['äpfel'], 'duplicate'],
  ];

  it.each(rules)('judges %s', (_name, word, others, expected) => {
    expect(spamWordProblem(word, others)).toBe(expected);
  });

  it('is refused by the fake like by the server: mixed-case duplicate and more than 200 words', async () => {
    const api = setup(FakeSettingsAdminApi).api;
    const base = FAKE_SETTINGS.security;
    const save = (spamWords: string[]): Promise<ApiError> =>
      refusal(
        firstValueFrom(
          api.save('security', { ...base, antispam: { ...base.antispam, spamWords } }),
        ),
      );

    expect((await save(['spam', 'SPAM'])).violations).toEqual([
      { field: 'antispam.spamWords.1', code: 'invalid' },
    ]);
    expect(
      (await save(Array.from({ length: SPAM_WORDS_MAX + 1 }, (_, i) => `w${i}`))).violations,
    ).toEqual([{ field: 'antispam.spamWords', code: 'too_long' }]);
  });
});

it('loads Contact and writes its complete module record without any platform members', async () => {
  const { api, http } = setup(HttpSettingsAdminApi);
  const url = '/api/admin/modules/contact/settings';
  const values = { confirmation: true, notifyOperator: false, retentionDays: 71 };
  const reading = firstValueFrom(api.page('content', 'contact', FAKE_SETTINGS.content));
  http.expectOne({ method: 'GET', url }).flush(values);
  const loaded = await reading;
  expect(loaded.legal.retentionDays).toBe(71);
  const saving = firstValueFrom(
    api.patch(
      'content',
      'contact',
      {},
      { ...loaded, contact: { ...loaded.contact, confirmation: false } },
    ),
  );
  const request = http.expectOne({ method: 'PUT', url });
  expect(request.request.body).toEqual({ ...values, confirmation: false });
  request.flush({ ...values, confirmation: false });
  expect((await saving).contact.confirmation).toBe(false);
  http.verify();
});

it('keeps the statistics switch out of PUT and refreshes the privacy wording', async () => {
  const { api, http } = setup(HttpSettingsAdminApi);
  const value = { retentionDays: 90, respectPrivacySignals: false };
  const saving = firstValueFrom(
    api.patch(
      'security',
      'statistics',
      {},
      {
        ...FAKE_SETTINGS.security,
        usage: { enabled: true, ...value },
        confirmPrivacySignals: true,
      },
    ),
  );
  const request = http.expectOne({ method: 'PUT', url: '/api/admin/modules/statistics/settings' });
  expect(request.request.body).toEqual({ ...value, confirmPrivacySignals: true });
  request.flush(value);
  const usagePrivacy = { ownText: false, templates: { en: 'Updated' } };
  http.expectOne('/api/admin/settings/security').flush({ usagePrivacy });
  await expect(saving).resolves.toMatchObject({ usagePrivacy, usage: { enabled: true, ...value } });
  http.verify();
});
