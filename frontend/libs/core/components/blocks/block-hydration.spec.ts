import {
  type ApplicationConfig,
  type ApplicationRef,
  ChangeDetectionStrategy,
  Component,
  InjectionToken,
  destroyPlatform,
  inject,
  provideAppInitializer,
} from '@angular/core';
import { bootstrapAppScopedEarlyEventContract } from '@angular/core/primitives/event-dispatch';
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
import { OperatorApi, maskContact } from '@basic/api';
import { TranslocoService } from '@jsverse/transloco';
import { firstValueFrom, of } from 'rxjs';

import { ContactNoscript } from '../../templates/public-shell/contact-noscript/contact-noscript';
import { provideCoreTexts } from '../../testing/texts';
import { ContactLink } from '../contact-link/contact-link';
import { RichText } from '../rich-text/rich-text';

import { BlockRegistry, provideBlockComponents, provideBlockHydration } from './block-registry';
import { Blocks } from './blocks';
import { TextBlock } from './text-block';

const WITH_BLOCKS = new InjectionToken<boolean>('hydration fixture with blocks');
const CONTACT_HTML = '<p>Contact <span class="bx-contact" data-kind="email"></span></p>';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Blocks, ContactLink, ContactNoscript, RichText],
  selector: 'bx-hydration-fixture',
  template: `<a href="#main" (click)="jump($event)">Skip</a>
    <main id="main" tabindex="-1">
      <bx-contact-link kind="email" />
      <bx-rich-text [html]="contactHtml" />
      @if (withBlocks) { <bx-blocks [blocks]="blocks" /> }
    </main>
    <bx-contact-noscript />`,
})
class HydrationFixture {
  protected readonly withBlocks = inject(WITH_BLOCKS);
  protected readonly contactHtml = CONTACT_HTML;
  protected readonly blocks = [
    {
      id: 'lazy',
      type: 'x-lazy',
      fields: {
        body: { html: '<p>Lazy content <span class="bx-contact" data-kind="email"></span></p>' },
      },
    },
  ];

  protected jump(event: Event): void {
    event.preventDefault();
  }
}

describe('block hydration and eager page interactions', () => {
  it.each([false, true])(
    'activates contacts and releases event replay, with SSR blocks=%s',
    async withBlocks => {
      TestBed.resetTestingModule();
      const runtime = globalThis as typeof globalThis & { ngServerMode?: boolean };
      const previousServerMode = runtime.ngServerMode;
      let app: ApplicationRef | undefined;
      const originalHead = document.head.innerHTML;
      const originalBody = document.body.innerHTML;
      runtime.ngServerMode = true;
      document.body.innerHTML = '<bx-hydration-fixture></bx-hydration-fixture>';
      const providers = (): ApplicationConfig => ({
        providers: [
          { provide: WITH_BLOCKS, useValue: withBlocks },
          provideCoreTexts(),
          provideAppInitializer(() => firstValueFrom(inject(TranslocoService).load('en'))),
          {
            provide: OperatorApi,
            useValue: {
              get: () =>
                of({ contacts: { email: maskContact('email', 'hydrated@example.invalid') } }),
            },
          },
          provideClientHydration(withIncrementalHydration()),
          provideBlockComponents({ 'x-lazy': () => Promise.resolve(TextBlock) }),
          provideBlockHydration(),
        ],
      });
      try {
        const html = await renderApplication(
          context =>
            bootstrapApplication(
              HydrationFixture,
              {
                providers: [providers().providers, provideServerRendering()],
              },
              context,
            ),
          {
            document,
            url: 'http://localhost/',
            allowedHosts: ['localhost'],
            platformProviders: [{ provide: ENABLE_DOM_EMULATION, useValue: false }],
          },
        );
        expect(html.includes('Lazy content')).toBe(withBlocks);
        expect(html).not.toContain('mailto:hydrated@example.invalid');
        const parsed = new DOMParser().parseFromString(html, 'text/html');
        document.body.innerHTML = parsed.body.innerHTML;
        const block = document.querySelector('bx-text-block');
        runtime.ngServerMode = false;
        bootstrapAppScopedEarlyEventContract(document.body, 'ng', ['click'], []);
        app = await bootstrapApplication(HydrationFixture, providers());
        await app.whenStable();
        if (withBlocks) {
          expect(block).not.toBeNull();
          expect(app.injector.get(BlockRegistry).component('x-lazy')).toBe(TextBlock);
        }
        expect(document.querySelector('bx-text-block')).toBe(block);
        expect(document.querySelectorAll('a[href="mailto:hydrated@example.invalid"]')).toHaveLength(
          withBlocks ? 3 : 2,
        );
        expect(document.querySelectorAll('bx-contact-link[ngh]')).toHaveLength(0);
        const link = document.querySelector('bx-hydration-fixture > a');
        expect(link?.hasAttribute('jsaction')).toBe(false);
        const click = new MouseEvent('click', { bubbles: true, cancelable: true });
        link?.dispatchEvent(click);
        expect(click.defaultPrevented).toBe(true);
      } finally {
        app?.destroy();
        destroyPlatform();
        runtime.ngServerMode = previousServerMode;
        document.head.innerHTML = originalHead;
        document.body.innerHTML = originalBody;
      }
    },
  );
});
