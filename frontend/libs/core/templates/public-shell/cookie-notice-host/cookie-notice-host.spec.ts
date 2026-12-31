import { PLATFORM_ID, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ConsentState } from '@basic/components';

import { provideCoreTexts, useLanguage } from '../../../testing/texts';
import { AccountState } from '../account-state';

import { CookieNoticeHost } from './cookie-notice-host';

describe('CookieNoticeHost', () => {
  it.each(['server', 'browser'])(
    'renders on %s without looking up signed-in accounts or scrolling default focus',
    async platform => {
      const account = jest.fn(() => ({ signedIn: signal(true) }));
      TestBed.configureTestingModule({
        providers: [
          provideCoreTexts(),
          { provide: PLATFORM_ID, useValue: platform },
          { provide: AccountState, useFactory: account },
          {
            provide: ConsentState,
            useValue: {
              visible: () => true,
              policy: () => ({ texts: { de: '<strong>Own notice</strong>' } }),
              editing: signal(false),
              selection: signal(false),
            },
          },
        ],
      });
      await useLanguage('de');
      const fixture = TestBed.createComponent(CookieNoticeHost);
      fixture.componentRef.setInput('locale', 'de');
      const root = fixture.nativeElement as HTMLElement;
      const document = root.ownerDocument;
      const view = document.defaultView;
      if (!view) throw new Error('The notice document has no window.');
      const scroll = jest.spyOn(view, 'scrollBy').mockImplementation(() => undefined);
      const viewportWidth = 800;
      const reservationBounds = jest
        .spyOn(root, 'getBoundingClientRect')
        .mockReturnValue(new DOMRect(0, view.innerHeight, viewportWidth, view.innerHeight / 2));
      expect(document.activeElement).toBe(document.body);
      fixture.detectChanges();
      expect(root.querySelector('[role="region"]')?.textContent).toContain(
        '<strong>Own notice</strong>',
      );
      expect(root.querySelector('strong')).toBeNull();
      if (platform === 'server') {
        expect(root.querySelector('.actions')?.hasAttribute('inert')).toBe(true);
        expect(root.classList.contains('enhanced')).toBe(false);
      } else {
        TestBed.tick();
        await fixture.whenStable();
        TestBed.tick();
        expect(root.classList.contains('enhanced')).toBe(true);
        expect(root.querySelector('.actions')?.hasAttribute('inert')).toBe(false);
      }
      expect(root.classList.contains('visible')).toBe(true);
      expect(root.style.getPropertyValue('--bx-consent-max-height')).toBe('50dvh');
      expect(root.querySelector('a')?.getAttribute('href')).toBe('/de/datenschutz');
      expect(root.querySelector('bx-cookie-notice')).not.toBeNull();
      expect(account).not.toHaveBeenCalled();
      expect(scroll).not.toHaveBeenCalled();
      if (platform === 'browser') {
        const frame = root.querySelector('bx-page-frame');
        if (!frame) throw new Error('The notice frame is missing.');
        jest.spyOn(frame, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 800, 210));
        view.dispatchEvent(new Event('resize'));
        fixture.detectChanges();
        expect(root.style.getPropertyValue('--bx-consent-height')).toBe('210px');
      } else {
        expect(root.style.getPropertyValue('--bx-consent-height')).toBe('50dvh');
      }
      scroll.mockRestore();
      reservationBounds.mockRestore();
    },
  );

  it('keeps a visible reservation, grows it when needed and shrinks it only below the viewport', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideCoreTexts(),
        { provide: PLATFORM_ID, useValue: 'browser' },
        {
          provide: ConsentState,
          useValue: {
            visible: () => true,
            policy: () => null,
            editing: signal(false),
            selection: signal(false),
          },
        },
      ],
    });
    await useLanguage();
    const fixture = TestBed.createComponent(CookieNoticeHost);
    fixture.componentRef.setInput('locale', 'en');
    const root = fixture.nativeElement as HTMLElement;
    const view = root.ownerDocument.defaultView;
    if (!view) throw new Error('The notice document has no window.');
    const maximumHeight = view.innerHeight / 2;
    const reservation = jest
      .spyOn(root, 'getBoundingClientRect')
      .mockReturnValue(new DOMRect(0, maximumHeight, view.innerWidth, maximumHeight));
    fixture.detectChanges();
    TestBed.tick();
    await fixture.whenStable();
    const frame = root.querySelector('bx-page-frame');
    if (!frame) throw new Error('The notice frame is missing.');
    const collapsedHeight = maximumHeight / 2;
    const expandedHeight = maximumHeight;
    const frameBounds = jest
      .spyOn(frame, 'getBoundingClientRect')
      .mockReturnValue(new DOMRect(0, 0, view.innerWidth, collapsedHeight));
    const resize = (): void => {
      view.dispatchEvent(new Event('resize'));
      fixture.detectChanges();
    };
    try {
      resize();
      expect(root.style.getPropertyValue('--bx-consent-height')).toBe('50dvh');
      // Being away from the absolute end is insufficient if part of the reservation is still visible.
      reservation.mockReturnValue(
        new DOMRect(0, view.innerHeight - 1, view.innerWidth, maximumHeight),
      );
      resize();
      expect(root.style.getPropertyValue('--bx-consent-height')).toBe('50dvh');

      reservation.mockReturnValue(new DOMRect(0, view.innerHeight, view.innerWidth, maximumHeight));
      resize();
      expect(root.style.getPropertyValue('--bx-consent-height')).toBe(`${collapsedHeight}px`);

      reservation.mockReturnValue(new DOMRect(0, 0, view.innerWidth, collapsedHeight));
      frameBounds.mockReturnValue(new DOMRect(0, 0, view.innerWidth, expandedHeight));
      resize();
      expect(root.style.getPropertyValue('--bx-consent-height')).toBe(`${expandedHeight}px`);

      reservation.mockReturnValue(new DOMRect(0, 0, view.innerWidth, expandedHeight));
      frameBounds.mockReturnValue(new DOMRect(0, 0, view.innerWidth, collapsedHeight));
      resize();
      expect(root.style.getPropertyValue('--bx-consent-height')).toBe(`${expandedHeight}px`);

      // A later render can reclaim the space once it is entirely below the viewport.
      reservation.mockReturnValue(
        new DOMRect(0, view.innerHeight, view.innerWidth, expandedHeight),
      );
      fixture.componentRef.setInput('locale', 'de');
      TestBed.tick();
      fixture.detectChanges();
      expect(root.style.getPropertyValue('--bx-consent-height')).toBe(`${collapsedHeight}px`);
    } finally {
      reservation.mockRestore();
      frameBounds.mockRestore();
    }
  });

  it.each(['connected', 'removed', 'body'])(
    'restores %s focus after saving without scrolling',
    async previous => {
      const visible = signal(true);
      const save = jest.fn(() => visible.set(false));
      TestBed.configureTestingModule({
        providers: [
          provideCoreTexts(),
          { provide: PLATFORM_ID, useValue: 'browser' },
          {
            provide: ConsentState,
            useValue: {
              visible,
              save,
              policy: () => null,
              editing: signal(false),
              selection: signal(false),
            },
          },
        ],
      });
      await useLanguage();
      const fixture = TestBed.createComponent(CookieNoticeHost);
      fixture.componentRef.setInput('locale', 'en');
      const root = fixture.nativeElement as HTMLElement;
      const document = root.ownerDocument;
      const main = document.createElement('main');
      main.id = 'main';
      main.tabIndex = -1;
      const opener = document.createElement('button');
      document.body.append(main, opener, root);
      try {
        if (previous !== 'body') opener.focus();
        fixture.detectChanges();
        TestBed.tick();
        await fixture.whenStable();
        fixture.detectChanges();
        if (previous === 'removed') opener.remove();
        const target = previous === 'connected' ? opener : main;
        const focus = jest.spyOn(target, 'focus');
        const button = root.querySelector('button');
        if (!button) throw new Error('The consent button is missing.');
        button.focus();
        button.click();
        fixture.detectChanges();
        expect(save).toHaveBeenCalledWith(false);
        expect(document.activeElement).toBe(target);
        expect(focus).toHaveBeenCalledWith({ preventScroll: true });
        expect(root.querySelector('bx-cookie-notice')).toBeNull();
      } finally {
        main.remove();
        opener.remove();
        root.remove();
      }
    },
  );

  it.each([
    ['a small element under the notice', 40, 100],
    ['the tall skip-link target', 2000, 0],
  ])('scrolls %s only as far as it can be cleared', async (_name, height, expected) => {
    TestBed.configureTestingModule({
      providers: [
        provideCoreTexts(),
        { provide: PLATFORM_ID, useValue: 'browser' },
        {
          provide: ConsentState,
          useValue: {
            visible: () => true,
            policy: () => null,
            editing: signal(false),
            selection: signal(false),
          },
        },
      ],
    });
    await useLanguage();
    const fixture = TestBed.createComponent(CookieNoticeHost);
    fixture.componentRef.setInput('locale', 'en');
    const root = fixture.nativeElement as HTMLElement;
    const document = root.ownerDocument;
    const view = document.defaultView;
    if (!view) throw new Error('The notice document has no window.');
    const scroll = jest.spyOn(view, 'scrollBy').mockImplementation(() => undefined);
    const target = document.createElement('main');
    target.tabIndex = -1;
    document.body.append(target, root);
    try {
      fixture.detectChanges();
      TestBed.tick();
      await fixture.whenStable();
      const frame = root.querySelector('bx-page-frame');
      if (!frame) throw new Error('The notice frame is missing.');
      jest.spyOn(frame, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 600, 390, 244));
      jest.spyOn(target, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 660, 390, height));
      target.focus();
      if (expected === 0) expect(scroll).not.toHaveBeenCalled();
      else expect(scroll).toHaveBeenCalledWith({ top: height + 60, behavior: 'instant' });
    } finally {
      target.remove();
      root.remove();
      scroll.mockRestore();
    }
  });
});
