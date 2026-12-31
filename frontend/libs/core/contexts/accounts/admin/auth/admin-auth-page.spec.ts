import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Title } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { AuthApi } from '@basic/api';
import { FAKE_API_OPTIONS, FakeAuthApi } from '@basic/api/fake';
import { SITE_NAME_FALLBACK } from '@basic/contexts/website/admin/site';
import { provideTransloco, type Translation, type TranslocoLoader } from '@jsverse/transloco';
import { type Observable, Subject, take } from 'rxjs';

import { polyfillDialog } from '../../../../testing/dialog';
import { settle } from '../../../../testing/settle';

import { AdminAuthPage } from './admin-auth-page';

@Component({
  imports: [AdminAuthPage],
  template: '<bx-admin-auth-page heading="auth.login.title" />',
})
class Host {}

/** A catalogue that arrives when the test says so: the late catalogue that used to leave a raw key in the tab. */
class DeferredLoader implements TranslocoLoader {
  public static readonly catalogue = new Subject<Translation>();

  public getTranslation(): Observable<Translation> {
    return DeferredLoader.catalogue.pipe(take(1));
  }
}

describe('AdminAuthPage title', () => {
  beforeAll(() => polyfillDialog());

  it('never shows a raw key while the catalogue is loading and then shows the translated title', async () => {
    DeferredLoader.catalogue.observers.length = 0;
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: AuthApi, useClass: FakeAuthApi },
        { provide: FAKE_API_OPTIONS, useValue: { delayMs: 0, failWith: null } },
        { provide: SITE_NAME_FALLBACK, useValue: 'Acme' },
        provideTransloco({
          config: { availableLangs: ['en'], defaultLang: 'en' },
          loader: DeferredLoader,
        }),
      ],
    });
    const title = TestBed.inject(Title);

    title.setTitle('Admin');
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    await fixture.whenStable();

    expect(title.getTitle()).toBe('Admin');

    DeferredLoader.catalogue.next({
      auth: { login: { title: 'Sign in' }, backToWebsite: 'Back to the website' },
      admin: {
        title: '{{site}} administration',
      },
    });
    await settle(fixture);

    expect(title.getTitle()).toBe('Sign in · Acme administration');
  });
});
