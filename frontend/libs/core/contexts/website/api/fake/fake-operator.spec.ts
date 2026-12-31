import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';

import { ApiError } from '../../../../api/api-error';
import { FAKE_API_OPTIONS } from '../../../../api/fake/fake-api';
import { decodeParts } from '../../../../api/masked-contact';

import { FAKE_OPERATOR, FakeOperatorAdminApi } from './fake-operator';

function fake(): FakeOperatorAdminApi {
  TestBed.configureTestingModule({
    providers: [
      FakeOperatorAdminApi,
      { provide: FAKE_API_OPTIONS, useValue: { delayMs: 0, failWith: null } },
    ],
  });

  return TestBed.inject(FakeOperatorAdminApi);
}

describe('FakeOperatorAdminApi', () => {
  it('refuses like the server: the matrix, the country code and an https website', async () => {
    const api = fake();
    const refused = firstValueFrom(
      api.save({
        ...FAKE_OPERATOR,
        registerCourt: null,
        offering: 'editorial',
        countryCode: 'Germany',
        website: 'http://example.org',
        systemRecipients: [],
      }),
    );

    await expect(refused).rejects.toEqual(
      new ApiError(422, {
        violations: [
          { field: 'systemRecipients', code: 'required' },
          { field: 'registerCourt', code: 'required' },
          { field: 'responsiblePerson', code: 'required' },
          { field: 'countryCode', code: 'invalid' },
          { field: 'website', code: 'invalid' },
        ],
      }),
    );
    await expect(firstValueFrom(api.get())).resolves.toEqual(FAKE_OPERATOR);
  });

  it('allows an edit with all transport overrides empty', async () => {
    const record = {
      ...FAKE_OPERATOR,
      city: 'Potsdam',
      fromAddress: '',
      bounceAddress: '',
      publicReplyAddress: '',
    };

    await expect(firstValueFrom(fake().save(record))).resolves.toEqual(record);
  });

  it('keeps a valid record for the next read', async () => {
    const api = fake();
    const changed = { ...FAKE_OPERATOR, city: 'Hamburg' };

    await expect(firstValueFrom(api.save(changed))).resolves.toEqual(changed);
    await expect(firstValueFrom(api.get())).resolves.toEqual(changed);
  });
});

it('keeps partial developer data, masks preview contacts and hides the credit when the company is cleared', async () => {
  const api = fake();
  const draft = {
    ...FAKE_OPERATOR,
    developerCompany: 'Agency',
    developerEmail: 'credit@example.org',
    developerPhone: '+49 30 5550142',
    developerCountryCode: 'de',
  };
  const stored = await firstValueFrom(api.save(draft));
  expect(stored.developerCountryCode).toBe('DE');
  const preview = await firstValueFrom(api.preview(stored, 'en'));
  expect(preview.operator.developer?.email?.kind).toBe('email');
  expect(decodeParts(preview.operator.developer?.email?.parts ?? [])).toBe(draft.developerEmail);
  expect(decodeParts(preview.operator.developer?.phone?.parts ?? [])).toBe(draft.developerPhone);
  expect(JSON.stringify(preview)).not.toContain(draft.developerEmail);
  expect(JSON.stringify(preview)).not.toContain(draft.developerPhone);
  const cleared = await firstValueFrom(api.save({ ...stored, developerCompany: null }));
  expect(cleared.developerEmail).toBe(draft.developerEmail);
  expect((await firstValueFrom(api.preview(cleared, 'en'))).operator.developer).toBeNull();
});
