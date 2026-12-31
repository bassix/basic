import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';

import { ProjectModuleApi } from './project-module';

function setup(): { api: ProjectModuleApi; http: HttpTestingController } {
  TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });

  return { api: TestBed.inject(ProjectModuleApi), http: TestBed.inject(HttpTestingController) };
}

describe('ProjectModuleApi', () => {
  it('reads and writes below the prefix of the module, with every segment encoded', async () => {
    const { api, http } = setup();
    const list = firstValueFrom(api.get<{ items: string[] }>('services', [], { area: 'web' }));

    const read = http.expectOne(request => request.url === '/api/admin/project/services');
    expect(read.request.params.get('area')).toBe('web');
    read.flush({ items: ['one'] });
    await expect(list).resolves.toEqual({ items: ['one'] });

    api.put('services', ['items', 'a/b'], { name: 'A' }).subscribe();
    const written = http.expectOne('/api/admin/project/services/items/a%2Fb');
    expect([written.request.method, written.request.body]).toEqual(['PUT', { name: 'A' }]);

    api.post('services', ['items'], {}).subscribe();
    expect(http.expectOne('/api/admin/project/services/items').request.method).toBe('POST');

    api.delete('services', ['items', '7']).subscribe();
    expect(http.expectOne('/api/admin/project/services/items/7').request.method).toBe('DELETE');
    http.verify();
  });

  it.each([
    ['another area of the admin API', 'users', ['..', '..', 'users']],
    ['an empty segment', 'services', ['items', '']],
    ['a name that is no module name', '../users', []],
    ['a name with a separator', 'my_services', []],
  ])('refuses %s without a request', (_case, module, segments) => {
    const { api, http } = setup();

    expect(() => api.get(module, segments)).toThrow('only below its own API prefix');
    http.verify();
  });
});
