import { destroyPlatform } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  bootstrapApplication,
  provideClientHydration,
  withIncrementalHydration,
} from '@angular/platform-browser';
import {
  provideServerRendering,
  renderApplication,
  ɵENABLE_DOM_EMULATION as ENABLE_DOM_EMULATION,
} from '@angular/platform-server';
import { provideRouter } from '@angular/router';

import { provideCoreTexts } from '../../../testing/texts';

import { ActionsPage } from './actions-page';

it('renders the translated zero count before the deferred actions hydrate', async () => {
  TestBed.resetTestingModule();
  const runtime = globalThis as typeof globalThis & { ngServerMode?: boolean };
  const serverMode = runtime.ngServerMode;
  const head = document.head.innerHTML;
  const body = document.body.innerHTML;
  try {
    runtime.ngServerMode = true;
    document.head.innerHTML = '<base href="/">';
    document.body.innerHTML = '<bx-styleguide-actions-page></bx-styleguide-actions-page>';
    const html = await renderApplication(
      context =>
        bootstrapApplication(
          ActionsPage,
          {
            providers: [
              provideCoreTexts(),
              provideRouter([{ path: '**', children: [] }]),
              provideClientHydration(withIncrementalHydration()),
              provideServerRendering(),
            ],
          },
          context,
        ),
      {
        document,
        url: 'http://localhost/en/styleguide/components/actions',
        allowedHosts: ['localhost'],
        platformProviders: [{ provide: ENABLE_DOM_EMULATION, useValue: false }],
      },
    );
    const parsed = new DOMParser().parseFromString(html, 'text/html');
    expect(parsed.querySelector('[data-testid="presses"]')?.textContent?.trim()).toBe('Pressed: 0');
    expect(
      parsed.querySelector('[data-testid="presses"]')?.previousElementSibling?.textContent?.trim(),
    ).toBe('Press me');
    expect(parsed.querySelector('a[bx-action-bar-link]')?.textContent?.trim()).toBe(
      'Content library',
    );
  } finally {
    destroyPlatform();
    runtime.ngServerMode = serverMode;
    document.head.innerHTML = head;
    document.body.innerHTML = body;
  }
});
