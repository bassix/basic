import { DOCUMENT } from '@angular/common';
import { PLATFORM_ID, REQUEST } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { SiteApi } from '@basic/api';
import { of } from 'rxjs';

import { provideCoreTexts, useLanguage } from '../../testing/texts';
import { CONSENT_WEBSITE, ConsentState } from '../cookie-notice/consent-state';

import { EmbedBlock } from './embed-block';

const address = 'https://www.youtube-nocookie.com/embed/abcdefghijk';
const version = 'v-' + 'p'.repeat(64);

async function render(
  enabled = true,
  cookie = '',
  server = false,
): Promise<ComponentFixture<EmbedBlock>> {
  TestBed.configureTestingModule({
    providers: [
      provideCoreTexts(),
      { provide: CONSENT_WEBSITE, useValue: true },
      {
        provide: SiteApi,
        useValue: { get: () => of({ cookieNotice: { enabled, version, texts: {} } }) },
      },
      { provide: PLATFORM_ID, useValue: server ? 'server' : 'browser' },
      {
        provide: REQUEST,
        useValue: { url: 'https://example.test/en', headers: { get: () => cookie } },
      },
    ],
  });
  TestBed.inject(DOCUMENT).cookie = 'bx_consent=; Path=/; Max-Age=0';
  await useLanguage();
  const fixture = TestBed.createComponent(EmbedBlock);
  fixture.componentRef.setInput('block', {
    id: 'film',
    type: 'embed',
    fields: { url: address, title: 'Video', caption: '' },
  });
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  return fixture;
}

describe('external video consent', () => {
  it('has no provider frame or source before consent in server HTML and retains the text link', async () => {
    const fixture = await render(true, '', true);
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('iframe')).toBeNull();
    expect(root.querySelector('[src]')).toBeNull();
    expect(root.querySelector('a')?.href).toBe(address);
    expect(root.querySelector('button')).toBeNull();
    expect(root.textContent).toContain('we need your consent');
  });

  it('loads one video for this view without storing a cookie, and removes it on withdrawal', async () => {
    const fixture = await render();
    const root = fixture.nativeElement as HTMLElement;
    const state = TestBed.inject(ConsentState);
    const save = jest.spyOn(state, 'save');
    root.querySelector('button')?.click();
    fixture.detectChanges();
    expect(root.querySelector('iframe')?.getAttribute('src')).toBe(address);
    expect(save).not.toHaveBeenCalled();
    state.save(false);
    fixture.detectChanges();
    expect(root.querySelector('iframe')).toBeNull();
  });

  it.each([false, true])(
    'preserves frames when disabled or accepted (enabled=%s)',
    async enabled => {
      const fixture = await render(enabled, `bx_consent=${version}.1`, true);
      const root = fixture.nativeElement as HTMLElement;
      expect(root.querySelector('iframe')?.getAttribute('src')).toBe(address);
    },
  );
});
