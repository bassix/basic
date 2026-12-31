import { provideHttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { FakeCommentsApi } from '@basic/contexts/comments/api/fake';
import { firstValueFrom } from 'rxjs';

import { FAKE_API_OPTIONS } from '../../../../api/fake/fake-api';

describe('FakeCommentsApi', () => {
  it('accepts a submission without making it public', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        FakeCommentsApi,
        { provide: FAKE_API_OPTIONS, useValue: { delayMs: 0, failWith: null } },
      ],
    });
    const api = TestBed.inject(FakeCommentsApi);
    const token = await firstValueFrom(api.token());
    expect(
      await firstValueFrom(
        api.send({
          ...token,
          post: 'post',
          locale: 'en',
          name: 'Private reader',
          email: 'private@example.invalid',
          message: 'Keep this pending.',
          hp: '',
        }),
      ),
    ).toEqual({ status: 'accepted' });
    expect((await firstValueFrom(api.list('post', 'en'))).items).toEqual([]);
    expect((await firstValueFrom(api.token(token))).ts0).toBe(token.ts0);
  });
});
