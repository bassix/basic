import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { Component, input } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { PublicModuleState, SessionApi, SiteApi } from '@basic/api';
import { type Locale } from '@basic/i18n';
import { provideTranslocoScope, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom, of } from 'rxjs';

import { ADMIN } from '../../../features/admin-language/admin-translation-loader';
import { find, frame } from '../../../testing/dom';
import { provideCoreTexts, useLanguage } from '../../../testing/texts';
import { STYLEGUIDE_SCOPE } from '../styleguide-texts';

import {
  CampaignRecipientsDemo,
  RECIPIENT_STAGES,
} from './campaign-recipients-demo/campaign-recipients-demo';
import { CommentsDemo } from './comments-demo/comments-demo';
import { ContentEditorDemo } from './content-editor-demo/content-editor-demo';
import { FEATURES, StyleguideFeatures } from './styleguide-features';
import { StyleguideNewsletter } from './styleguide-newsletter';

/** Page wiring is separate from the real recipient and content picker flows covered by their demo specs. */
@Component({ selector: 'bx-campaign-recipients-demo', template: '' })
class RecipientDemoStub {
  public readonly variant = input('outbox');
}

@Component({ selector: 'bx-content-editor-demo', template: '' })
class ContentDemoStub {
  public readonly variant = input('closed');
  public readonly mode = input('section');
}

@Component({ selector: 'bx-comments-demo', template: '' })
class CommentsDemoStub {
  public readonly variant = input('open');
}

@Component({
  imports: [StyleguideFeatures, StyleguideNewsletter],
  providers: [provideTranslocoScope(STYLEGUIDE_SCOPE)],
  template: '<bx-styleguide-features /><bx-styleguide-newsletter />',
})
class Host {}

async function render(locale: Locale = 'en', modules?: readonly string[]): Promise<HTMLElement> {
  TestBed.configureTestingModule({
    providers: [
      provideCoreTexts(),
      provideRouter([]),
      { provide: SiteApi, useValue: { get: () => of(modules === undefined ? {} : { modules }) } },
      { provide: SessionApi, useValue: { get: () => of({ authenticated: false }) } },
    ],
  });
  await useLanguage(locale);
  const fixture = TestBed.createComponent(Host);

  for (let round = 0; round < 2; round++) {
    fixture.detectChanges();
    await fixture.whenStable();
    await frame();
    fixture.detectChanges();
  }

  expect(
    fixture.debugElement
      .queryAll(By.directive(RecipientDemoStub))
      .map(demo => (demo.componentInstance as RecipientDemoStub).variant()),
  ).toEqual(RECIPIENT_STAGES.flatMap(stage => [stage, stage]));

  return fixture.nativeElement as HTMLElement;
}

const section = (root: HTMLElement, anchor: string): HTMLElement =>
  find(root, `bx-styleguide-section > section#${anchor}`);

describe('StyleguideFeatures', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      errorOnUnknownElements: true,
      errorOnUnknownProperties: true,
    });
    TestBed.overrideComponent(StyleguideFeatures, {
      remove: { imports: [CampaignRecipientsDemo, ContentEditorDemo, CommentsDemo] },
      add: { imports: [RecipientDemoStub, ContentDemoStub, CommentsDemoStub] },
    });
  });
  it('shows narrow language and pending states and a static staff save bar in both schemes', async () => {
    const root = section(await render(), 'account-profile');
    for (const scheme of ['light', 'dark']) {
      const stage = find(root, '[data-scheme="' + scheme + '"]');
      expect(stage.querySelector('.narrow bx-select')).not.toBeNull();
      expect(stage.querySelector('.narrow bx-badge')).not.toBeNull();
      expect(find(stage, '.staff-card bx-profile-save-bar.specimen').textContent).toContain(
        '09:41',
      );
    }
  });

  it('shows shared save recovery in both schemes with the retained-draft explanation', async () => {
    const root = section(await render(), 'admin-save-recovery');
    expect(root.querySelector('bx-profile-save-bar')).toBeNull();
    expect(root.querySelectorAll('bx-admin-save-demo')).toHaveLength(2);
    expect(root.querySelectorAll('bx-admin-save-recovery')).toHaveLength(2);
    expect(root.textContent).toContain('No response arrived in time. Your edits are still here.');
    expect(root.textContent).toContain('Retry save');
    expect(root.textContent).toContain('Reload saved details');
  });

  it('names a folder that exists for every feature', () => {
    for (const { folder } of FEATURES) {
      expect({
        folder,
        exists: existsSync(join(__dirname, '..', '..', '..', folder)),
      }).toEqual({
        folder,
        exists: true,
      });
    }
  });

  it('lists every feature with its purpose, application and e-mails; the mails of sign-in are its own', async () => {
    const root = await render();
    const rows = Array.from(section(root, 'features').querySelectorAll('tbody tr'), row =>
      Array.from(row.querySelectorAll('th, td'), cell => cell.textContent?.trim() ?? ''),
    );

    expect(rows).toHaveLength(FEATURES.length);
    const folders = section(root, 'features').querySelectorAll('tbody code');
    FEATURES.forEach(({ folder }, index) => {
      expect(folders[index]?.getAttribute('title')).toBe('libs/core/' + folder);
      expect(folders[index]?.textContent).not.toContain('/');
    });
    expect(rows.find(row => row[0] === 'Sign-in')).toEqual([
      'Sign-in',
      expect.stringContaining('invitation'),
      'Admin',
      'Invitation, password reset',
      'admin-auth',
    ]);
    expect(rows.find(row => row[0] === 'Contact')?.[2]).toBe('Website');
    expect(rows.find(row => row[0] === 'Contact')?.[4]).toBe('contact');
    expect(rows.find(row => row[0] === 'Contact requests')?.[4]).toBe('admin-contact');
    expect(rows.find(row => row[0] === 'Comments')?.[2]).toBe('Website');
    expect(section(root, 'comments').querySelector('bx-comments-demo')).not.toBeNull();
  });

  it.each<Locale>(['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'])(
    'shows no raw key in %s',
    async locale => {
      const root = await render(locale);

      expect(root.textContent).not.toMatch(/styleguide\.[a-z]/);
    },
  );

  it('wires every recipient stage into both schemes', async () => {
    const root = section(await render(), 'campaign-recipients');
    expect(
      Array.from(root.querySelectorAll('[data-recipient-stage]'), stage => [
        stage.getAttribute('data-recipient-stage'),
        Array.from(stage.querySelectorAll('[data-scheme]'), scheme =>
          scheme.getAttribute('data-scheme'),
        ),
      ]),
    ).toEqual(
      ['outbox', 'anonymous', 'long', 'erased', 'empty', 'error', 'loading', 'confirmation'].map(
        stage => [stage, ['light', 'dark']],
      ),
    );
  });

  it.each([undefined, []])(
    'demonstrates newsletter sections and forms independently of site modules %p',
    async modules => {
      const root = section(await render('en', modules), 'features-newsletter');
      expect(
        Array.from(root.querySelectorAll('.newsletter-demo'), stage => [
          stage.getAttribute('data-scheme'),
          stage.querySelectorAll('bx-newsletter-section.narrow, bx-newsletter-section.wide').length,
        ]),
      ).toEqual([
        ['light', 2],
        ['dark', 2],
      ]);
      const ids = Array.from(
        root.querySelectorAll('bx-newsletter-section section'),
        element => element.id,
      );
      expect(new Set(ids).size).toBe(4);
      expect(root.querySelectorAll('bx-newsletter-signup form')).toHaveLength(4);
      expect(
        await firstValueFrom(TestBed.inject(PublicModuleState).publicActive('newsletter')),
      ).toBe(false);
    },
  );

  it('waits for the style guide labels when the admin scope loads first, in both schemes', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideCoreTexts(),
        provideRouter([]),
        { provide: SessionApi, useValue: { get: () => of({ authenticated: false }) } },
      ],
    });
    await useLanguage();
    await firstValueFrom(
      TestBed.inject(TranslocoService).selectTranslate(
        'publishDialog.images.heading',
        {},
        {
          scope: 'admin',
          loader: ADMIN,
        },
      ),
    );
    const catalogue = await import('@basic/i18n/en/styleguide.json');
    let release = (): void => undefined;
    const delayed = new Promise<typeof catalogue>(resolve => {
      release = () => resolve(catalogue);
    });
    const loader = typeof STYLEGUIDE_SCOPE === 'object' ? STYLEGUIDE_SCOPE.loader : undefined;
    if (loader === undefined) throw new Error('The style guide scope needs its inline loader');
    const load = jest.spyOn(loader, 'en').mockReturnValue(delayed);

    try {
      const fixture = TestBed.createComponent(Host);
      const demo = TestBed.createComponent(CampaignRecipientsDemo);
      demo.componentRef.setInput('variant', 'confirmation');
      fixture.detectChanges();
      demo.detectChanges();
      await frame();
      fixture.detectChanges();
      const pageRoot = fixture.nativeElement as HTMLElement;
      const root = section(pageRoot, 'publish-dialog');
      const labels = (): string[][] =>
        Array.from(root.querySelectorAll('.publish-demo'), stage =>
          Array.from(
            stage.querySelectorAll('bx-publish-dialog-demo > bx-button button'),
            button => button.textContent?.trim() ?? '',
          ),
        );

      expect(labels()).toEqual([
        ['', '', ''],
        ['', '', ''],
      ]);
      const demoRoot = demo.nativeElement as HTMLElement;
      expect(demoRoot.querySelector('bx-campaign-recipients')).toBeNull();
      release();
      await fixture.whenStable();
      await demo.whenStable();
      await frame();
      fixture.detectChanges();
      demo.detectChanges();

      expect(labels()).toEqual([
        ['Ready', 'Needs a fix', 'No permission'],
        ['Ready', 'Needs a fix', 'No permission'],
      ]);
      for (const stage of root.querySelectorAll('.publish-demo')) {
        expect(stage.querySelectorAll('bx-publish-dialog-demo')).toHaveLength(4);
        expect(stage.querySelector('bx-accordion-item summary')?.textContent).toContain(
          'Language status',
        );
      }
      expect(demoRoot.querySelectorAll('bx-campaign-recipients')).toHaveLength(1);
      const confirmation = demoRoot;
      expect(confirmation.querySelector('.confirmation')?.textContent).toContain('Community news');
      find<HTMLButtonElement>(
        confirmation,
        '.confirmation bx-button[data-variant="primary"] button',
      ).click();
      await fixture.whenStable();
      await demo.whenStable();
      await frame();
      fixture.detectChanges();
      demo.detectChanges();
      expect(confirmation.querySelector('.confirmation')).toBeNull();
      expect(confirmation.querySelector('bx-table')).not.toBeNull();
    } finally {
      release();
      load.mockRestore();
    }
  });
});
