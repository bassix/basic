import { DOCUMENT } from '@angular/common';
import { PLATFORM_ID, REQUEST } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { SiteApi } from '@basic/api';
import { of } from 'rxjs';

import { CONSENT_COOKIE, CONSENT_MAX_AGE, consentCookie, readConsent } from './consent-cookie';
import { CONSENT_WEBSITE, ConsentState } from './consent-state';

const version = 'v-' + 'p'.repeat(64);
const policy = { enabled: true, version, texts: {} };

function setup(cookie = '', enabled = true, server = false, path = '/en'): ConsentState {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: CONSENT_WEBSITE, useValue: true },
      { provide: SiteApi, useValue: { get: () => of({ cookieNotice: { ...policy, enabled } }) } },
      { provide: PLATFORM_ID, useValue: server ? 'server' : 'browser' },
      {
        provide: REQUEST,
        useValue: { url: `https://example.test${path}`, headers: { get: () => cookie } },
      },
    ],
  });
  const document = TestBed.inject(DOCUMENT);
  document.cookie = `${CONSENT_COOKIE}=; Path=/; Max-Age=0`;
  if (!server && cookie) document.cookie = `${cookie}; Path=/`;
  return TestBed.inject(ConsentState);
}

describe('cookie consent', () => {
  afterEach(() => {
    TestBed.inject(DOCUMENT).cookie = `${CONSENT_COOKIE}=; Path=/; Max-Age=0`;
  });

  it.each([
    '',
    'bx_consent=broken',
    'bx_consent=v1-1.1',
    'bx_consent=v1-2.2',
    'bx_consent=v1-2.1.extra',
    `bx_consent=${version}.2`,
    `bx_consent=${version}.1.extra`,
    `bx_consent=v-${'b'.repeat(64)}.1`,
  ])('treats missing, damaged or obsolete %s as no choice', header => {
    expect(readConsent(header, policy.version)).toBeNull();
  });

  it('stores only a version and category with the required lifetime', () => {
    expect(consentCookie(version, true)).toBe(
      `bx_consent=${version}.1; Path=/; Max-Age=${CONSENT_MAX_AGE}; SameSite=Lax`,
    );
    expect(CONSENT_MAX_AGE).toBe(15_552_000);
    expect(readConsent(`bx_lang=de; bx_consent=${version}.0`, version)).toBe(false);
  });

  it.each([
    'v1-2',
    'v1-' + 'a'.repeat(64),
    'v-' + 'a'.repeat(63),
    'v-' + 'a'.repeat(65),
    'v-' + 'q'.repeat(64),
    'v-' + '0'.repeat(64),
    'v-' + 'a'.repeat(64) + '\n',
  ])('refuses a malformed policy version %s even with a matching cookie', invalid => {
    expect(readConsent(`bx_consent=${invalid}.1`, invalid)).toBeNull();
  });

  it.each([true, false])('reads request consent %s before server rendering', external => {
    const state = setup(`bx_consent=${version}.${external ? 1 : 0}`, true, true);
    expect(state.visible()).toBe(false);
    expect(state.external()).toBe(external);
  });

  it('saves once, reopens the current choice, and applies withdrawal immediately', () => {
    const state = setup();
    const document = TestBed.inject(DOCUMENT);
    const write = jest.spyOn(document, 'cookie', 'set');
    expect(state.visible()).toBe(true);
    expect(state.external()).toBe(false);
    state.save(true);
    expect(write).toHaveBeenCalledTimes(1);
    expect(state.visible()).toBe(false);
    expect(state.external()).toBe(true);
    state.open();
    expect(state.visible()).toBe(true);
    expect(state.selection()).toBe(true);
    state.save(false);
    expect(state.external()).toBe(false);
    expect(state.revision()).toBe(2);
    write.mockRestore();
  });

  it('ignores consent while the operator switch is off', () => {
    const state = setup(`bx_consent=${version}.0`, false);
    expect(state.visible()).toBe(false);
    expect(state.eligible()).toBe(false);
    expect(state.external()).toBe(true);
  });

  it('picks up another tab’s cookie on the next view without writing again', async () => {
    const state = setup();
    TestBed.inject(DOCUMENT).cookie = `bx_consent=${version}.0; Path=/`;
    await TestBed.inject(Router).navigateByUrl('/');
    expect(state.choice()).toBe(false);
    expect(state.visible()).toBe(false);
    expect(state.external()).toBe(false);
  });

  it('suppresses the live notice on the style guide including query and fragment views', async () => {
    const state = setup();
    TestBed.inject(Router).resetConfig([{ path: 'en/styleguide', children: [] }]);
    for (const path of ['/en/styleguide', '/en/styleguide?theme=dark', '/en/styleguide#example']) {
      await TestBed.inject(Router).navigateByUrl(path);
      expect(state.visible()).toBe(false);
    }
  });

  it('suppresses the style guide in initial server HTML before the router has navigated', () => {
    const state = setup('', true, true, '/en/styleguide/components/overlays');
    expect(TestBed.inject(Router).url).toBe('/');
    expect(state.visible()).toBe(false);
    expect(state.eligible()).toBe(false);
  });
});
