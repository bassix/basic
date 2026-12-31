import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';

import { ApiError } from '../../../../api/api-error';
import { FAKE_OPERATOR, FAKE_OPERATOR_RULES } from '../fake/fake-operator';

import { HttpOperatorAdminApi, OperatorAdminApi } from './operator';
import { EMPTY_OPERATOR, operatorFieldFilled, operatorRequirements } from './operator-rules';

function setup(): { api: OperatorAdminApi; http: HttpTestingController } {
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: OperatorAdminApi, useClass: HttpOperatorAdminApi },
    ],
  });

  return { api: TestBed.inject(OperatorAdminApi), http: TestBed.inject(HttpTestingController) };
}

describe('HttpOperatorAdminApi', () => {
  it('reads the record and the rule matrix with GET', async () => {
    const { api, http } = setup();
    const record = firstValueFrom(api.get());
    const rules = firstValueFrom(api.rules());

    http.expectOne({ method: 'GET', url: '/api/admin/operator' }).flush(FAKE_OPERATOR);
    http.expectOne({ method: 'GET', url: '/api/admin/operator/rules' }).flush(FAKE_OPERATOR_RULES);
    await expect(record).resolves.toEqual(FAKE_OPERATOR);
    await expect(rules).resolves.toEqual(FAKE_OPERATOR_RULES);
  });

  it('replaces the record with PUT as JSON', async () => {
    const { api, http } = setup();
    const saved = firstValueFrom(api.save(FAKE_OPERATOR));
    const request = http.expectOne('/api/admin/operator');

    expect(request.request.method).toBe('PUT');
    expect(request.request.headers.get('Content-Type')).toBe('application/json');
    expect(request.request.body).toBe(FAKE_OPERATOR);
    request.flush(FAKE_OPERATOR);
    await expect(saved).resolves.toEqual(FAKE_OPERATOR);
  });

  it('keeps the dotted field paths of a 422', async () => {
    const { api, http } = setup();
    const saved = firstValueFrom(api.save(FAKE_OPERATOR));

    http.expectOne('/api/admin/operator').flush(
      {
        status: 422,
        violations: [
          { field: 'registerCourt', code: 'required' },
          { field: 'representatives.1.name', code: 'too_long' },
          { field: 'a.b.c.d', code: 'invalid' },
        ],
      },
      { status: 422, statusText: 'Unprocessable' },
    );
    await expect(saved).rejects.toEqual(
      new ApiError(422, {
        violations: [
          { field: 'registerCourt', code: 'required' },
          { field: 'representatives.1.name', code: 'too_long' },
        ],
      }),
    );
  });

  it('asks for the preview with POST /api/admin/legal/preview', async () => {
    const { api, http } = setup();
    const preview = firstValueFrom(api.preview(FAKE_OPERATOR, 'de'));
    const request = http.expectOne('/api/admin/legal/preview');

    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ locale: 'de', operator: FAKE_OPERATOR });
    request.flush({ operator: {}, legalNotice: {} });
    await expect(preview).resolves.toEqual({ operator: {}, legalNotice: {} });
  });

  it('knows exactly the fields of the OperatorAdmin and OperatorRules schemas of the API (R-12-10)', () => {
    const openapi = JSON.parse(
      readFileSync(
        join(__dirname, '..', '..', '..', '..', '..', '..', '..', 'docs', 'api', 'openapi.json'),
        'utf8',
      ),
    ) as {
      components: { schemas: Record<'OperatorAdmin' | 'OperatorRules', { properties: object }> };
    };

    expect(Object.keys(openapi.components.schemas.OperatorAdmin.properties)).toEqual(
      Object.keys(EMPTY_OPERATOR),
    );
    expect(Object.keys(openapi.components.schemas.OperatorRules.properties).sort()).toEqual(
      Object.keys(FAKE_OPERATOR_RULES).sort(),
    );
  });
});

describe('operatorRequirements', () => {
  const facts = (legalForm: string, offering = 'company', countryCode = 'DE') => ({
    legalForm,
    offering,
    countryCode,
  });

  it('requires the register details for a registered legal form only', () => {
    expect(operatorRequirements(FAKE_OPERATOR_RULES, facts('gmbh')).required).toContain(
      'registerCourt',
    );
    expect(
      operatorRequirements(FAKE_OPERATOR_RULES, facts('sole_proprietor')).required,
    ).not.toContain('registerCourt');
  });

  it('shows and requires the responsible person for an editorial offering only', () => {
    const editorial = operatorRequirements(FAKE_OPERATOR_RULES, facts('gbr', 'editorial'));
    const company = operatorRequirements(FAKE_OPERATOR_RULES, facts('gbr'));

    expect(editorial.required.has('responsiblePerson')).toBe(true);
    expect(editorial.shown.has('responsibleAddress')).toBe(true);
    expect(company.shown.has('responsiblePerson')).toBe(false);
    expect(company.shown.has('responsibleAddress')).toBe(false);
    expect(company.shown.has('city')).toBe(true);
  });

  it('applies a rule only when every condition holds', () => {
    const rules = {
      ...FAKE_OPERATOR_RULES,
      rules: [{ when: { countryCode: ['AT'], legalForm: ['gmbh'] }, require: ['vatId' as const] }],
    };

    expect(operatorRequirements(rules, facts('gmbh', 'company', 'AT')).required).toContain('vatId');
    expect(operatorRequirements(rules, facts('gmbh', 'company', ' at ')).required).toContain(
      'vatId',
    );
    expect(operatorRequirements(rules, facts('gmbh', 'company', 'DE')).required).not.toContain(
      'vatId',
    );
    expect(operatorRequirements(rules, facts('ag', 'company', 'AT')).required).not.toContain(
      'vatId',
    );
  });

  it('counts a person as filled by a name or by the owner, a list by one entry', () => {
    expect(operatorFieldFilled(FAKE_OPERATOR, 'contactPerson')).toBe(true);
    expect(operatorFieldFilled(EMPTY_OPERATOR, 'owner')).toBe(false);
    expect(operatorFieldFilled(EMPTY_OPERATOR, 'contactRecipients')).toBe(false);
    expect(operatorFieldFilled(FAKE_OPERATOR, 'contactRecipients')).toBe(true);
    expect(operatorFieldFilled(EMPTY_OPERATOR, 'tradeName')).toBe(false);
  });
});
