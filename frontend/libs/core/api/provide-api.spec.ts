import { FetchBackend, HttpBackend, HttpXhrBackend } from '@angular/common/http';
import { type EnvironmentProviders } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { provideAdminApi, provideApi } from './provide-api';

function backendOf(providers: EnvironmentProviders): HttpBackend {
  TestBed.configureTestingModule({ providers: [providers] });

  return TestBed.inject(HttpBackend);
}

describe('provideApi and provideAdminApi', () => {
  it('keeps fetch for the public app (SSR)', () => {
    expect(backendOf(provideApi())).toBeInstanceOf(FetchBackend);
  });

  it('gives the admin the XMLHttpRequest backend (upload progress, R-32-04)', () => {
    expect(backendOf(provideAdminApi())).toBeInstanceOf(HttpXhrBackend);
  });
});
