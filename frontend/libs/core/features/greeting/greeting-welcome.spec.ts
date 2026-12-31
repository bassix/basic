import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { PLATFORM_ID, TransferState, makeStateKey } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TranslocoService, provideTransloco } from '@jsverse/transloco';

import { GreetingWelcome, nameWidth } from './greeting-welcome';

const HOSTILE = ['<img src=x onerror=alert(1)>', '"><script>alert(1)</script>'];

function configure(platform: 'browser' | 'server'): void {
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      provideRouter([]),
      { provide: PLATFORM_ID, useValue: platform },
      provideTransloco({ config: { availableLangs: ['en'], defaultLang: 'en' } }),
    ],
  });
  TestBed.inject(TranslocoService).setTranslation({
    home: {
      hero: {
        hello: 'Hello,',
        subline: 'A line',
        another: 'Another',
      },
    },
  });
}

function assertInert(root: HTMLElement, name: string): void {
  expect(root.querySelector('img, script')).toBeNull();
  expect(root.querySelector('.bx-welcome-name')?.getAttribute('aria-label')).toBe(name);
  expect(
    Array.from(root.querySelectorAll('.bx-welcome-letter'))
      .map(letter => letter.textContent)
      .join('')
      .replaceAll('\u00a0', ' '),
  ).toBe(name);
}

describe('GreetingWelcome with a hostile name', () => {
  it.each(HOSTILE)(
    'renders %s as inert text, also after the transfer state round trip',
    async name => {
      configure('server');
      const server = TestBed.createComponent(GreetingWelcome);

      TestBed.inject(HttpTestingController).expectOne('/api/greeting').flush({ name });
      await server.whenStable();
      assertInert(server.nativeElement as HTMLElement, name);

      // what the server writes into the page and the browser reads back: JSON text, never markup
      const json = TestBed.inject(TransferState).toJson();

      TestBed.resetTestingModule();
      configure('browser');
      TestBed.inject(TransferState).set(
        makeStateKey<string>('greeting'),
        (JSON.parse(json) as { greeting: string }).greeting,
      );
      const browser = TestBed.createComponent(GreetingWelcome);

      TestBed.inject(HttpTestingController).expectNone('/api/greeting');
      await browser.whenStable();
      assertInert(browser.nativeElement as HTMLElement, name);
    },
  );
});

describe('GreetingWelcome heading', () => {
  it('names the heading once, with the button beside the name but outside the heading name', async () => {
    configure('browser');
    const fixture = TestBed.createComponent(GreetingWelcome);

    TestBed.inject(HttpTestingController).expectOne('/api/greeting').flush({ name: 'Ada' });
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const heading = root.querySelector('h1');

    expect(heading?.getAttribute('aria-label')).toBe('Hello, Ada');
    expect(heading?.querySelector('.bx-welcome-row bx-icon-button')).not.toBeNull();
    expect(root.querySelector('.actions bx-icon-button')).toBeNull();
  });

  it('puts "Hello," and the name on one line of the heading, sized by the width of both', async () => {
    configure('browser');
    const fixture = TestBed.createComponent(GreetingWelcome);

    TestBed.inject(HttpTestingController).expectOne('/api/greeting').flush({ name: 'Ada' });
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const line = root.querySelector<HTMLElement>('h1 .bx-welcome-line');

    expect(line?.querySelector('.bx-welcome-hello')?.textContent).toBe('Hello,');
    expect(line?.querySelector('.bx-welcome-name')?.getAttribute('aria-label')).toBe('Ada');
    expect(line?.style.getPropertyValue('--w')).toBe(String(nameWidth('Hello, Ada')));
  });

  it('has no scroll hint and no colour areas behind the welcome text', async () => {
    configure('browser');
    const fixture = TestBed.createComponent(GreetingWelcome);

    TestBed.inject(HttpTestingController).expectOne('/api/greeting').flush({ name: 'Ada' });
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;

    expect(root.querySelector('[class*="bx-hero"]')).toBeNull();
  });
});

describe('GreetingWelcome content', () => {
  async function render(): Promise<HTMLElement> {
    configure('browser');
    const fixture = TestBed.createComponent(GreetingWelcome);

    TestBed.inject(HttpTestingController).expectOne('/api/greeting').flush({ name: 'Ada' });
    await fixture.whenStable();

    return fixture.nativeElement as HTMLElement;
  }

  it('greets the name from the API in the level 1 heading, with the button for another name', async () => {
    const root = await render();
    const headings = root.querySelectorAll('h1, [role=heading][aria-level="1"]');

    expect(headings).toHaveLength(1);
    expect(headings[0]?.textContent?.replace(/\s+/g, ' ').trim()).toBe('Hello, Ada');
    expect(root.querySelector('button[aria-label="Another"]')).not.toBeNull();
  });

  it('offers no links to private pages', async () => {
    const root = await render();

    expect(root.querySelectorAll('a')).toHaveLength(0);
    expect(root.textContent).not.toContain('Open admin');
  });

  it('draws the name letter by letter and names it once for screen readers', async () => {
    const root = await render();
    const name = root.querySelector('.bx-welcome-name');
    const letters = Array.from(root.querySelectorAll('.bx-welcome-letter'));

    expect(name?.getAttribute('aria-label')).toBe('Ada');
    expect(letters.map(letter => letter.textContent)).toEqual(['A', 'd', 'a']);
    expect(letters.map(letter => (letter as HTMLElement).style.getPropertyValue('--i'))).toEqual([
      '0',
      '1',
      '2',
    ]);
    expect(letters.every(letter => letter.getAttribute('aria-hidden') === 'true')).toBe(true);
  });
});

describe('nameWidth', () => {
  it('rates wide letters wider than narrow ones and stays above a lowercase estimate', () => {
    expect(nameWidth('WWWWWWWWWWWW')).toBeGreaterThan(nameWidth('Mateusz') * 2);
    expect(nameWidth('iiiiiii')).toBeLessThan(nameWidth('Mateusz'));
    expect(nameWidth('')).toBe(1);
  });
});
