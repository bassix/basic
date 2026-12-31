import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';

import { ApiError } from '../api-error';
import { FAKE_HEALTH } from '../fake';

import { HEALTH_FAILED, HealthApi, HttpHealthApi } from './health';

function setup(): { api: HealthApi; http: HttpTestingController } {
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: HealthApi, useClass: HttpHealthApi },
    ],
  });

  return { api: TestBed.inject(HealthApi), http: TestBed.inject(HttpTestingController) };
}

describe('HttpHealthApi', () => {
  it('reads GET /api/health', async () => {
    const { api, http } = setup();
    const answer = firstValueFrom(api.get());

    http.expectOne('/api/health').flush(FAKE_HEALTH);
    await expect(answer).resolves.toEqual(FAKE_HEALTH);
  });

  it('keeps the failing key and independent service states on a configuration 503', async () => {
    const { api, http } = setup();
    const answer = firstValueFrom(api.get());
    const health = { ...FAKE_HEALTH, status: 'failed', configurationError: 'APP_PUBLIC_BASE_URL' };

    http.expectOne('/api/health').flush(health, { status: 503, statusText: 'Unavailable' });
    await expect(answer).resolves.toEqual(health);
  });

  it('discards arbitrary configuration text on a 503', async () => {
    const { api, http } = setup();
    const answer = firstValueFrom(api.get());

    http
      .expectOne('/api/health')
      .flush(
        { ...HEALTH_FAILED, configurationError: 'origin-canary' },
        { status: 503, statusText: 'Unavailable' },
      );
    await expect(answer).resolves.toEqual(HEALTH_FAILED);
  });

  it('reads the 503 of an unready backend as a failed system, and fails on anything else', async () => {
    const { api, http } = setup();
    const failed = firstValueFrom(api.get());

    http.expectOne('/api/health').flush({}, { status: 503, statusText: 'Unavailable' });
    await expect(failed).resolves.toEqual(HEALTH_FAILED);

    const broken = firstValueFrom(api.get());

    http.expectOne('/api/health').flush({}, { status: 500, statusText: 'Error' });
    await expect(broken).rejects.toEqual(new ApiError(500));
  });

  it('expects the fields of the Health schema of the API (R-12-10)', () => {
    const openapi = JSON.parse(
      readFileSync(
        join(__dirname, '..', '..', '..', '..', '..', 'docs', 'api', 'openapi.json'),
        'utf8',
      ),
    ) as {
      components: {
        schemas: { Health: { properties: Record<keyof typeof HEALTH_FAILED, unknown> } };
      };
    };

    expect(openapi.components.schemas.Health.properties.configurationError).toMatchObject({
      type: ['string', 'null'],
    });
    expect(Object.keys(openapi.components.schemas.Health.properties).sort()).toEqual(
      Object.keys(HEALTH_FAILED).sort(),
    );
  });
});
