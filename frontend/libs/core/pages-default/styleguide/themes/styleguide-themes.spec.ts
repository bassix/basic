import { Component } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { ThemeService } from '@basic/components';
import { provideTranslocoScope } from '@jsverse/transloco';

import { find } from '../../../testing/dom';
import { itStarter } from '../../../testing/starter-themes';
import { provideCoreTexts, useLanguage } from '../../../testing/texts';
import { StyleguidePresets } from '../presets';
import { STYLEGUIDE_DATA } from '../styleguide-data';
import { STYLEGUIDE_SCOPE } from '../styleguide-texts';

import { StyleguideThemes } from './styleguide-themes';

@Component({
  imports: [StyleguideThemes],
  providers: [StyleguidePresets, provideTranslocoScope(STYLEGUIDE_SCOPE)],
  template: '<bx-styleguide-themes />',
})
class Host {}

async function render(lang: 'en' | 'de' = 'en'): Promise<{
  root: HTMLElement;
  update: () => Promise<void>;
}> {
  TestBed.configureTestingModule({ providers: [provideCoreTexts()] });
  await useLanguage(lang);
  const fixture: ComponentFixture<Host> = TestBed.createComponent(Host);
  const update = async (): Promise<void> => {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };

  await update();
  await update();

  return { root: fixture.nativeElement as HTMLElement, update };
}

afterEach(() => {
  document.cookie = 'bx_theme=; Path=/; Max-Age=0';
  document.cookie = 'bx_scheme=; Path=/; Max-Age=0';
  document.documentElement.removeAttribute('data-scheme');
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.removeAttribute('style');
});

describe('StyleguideThemes', () => {
  it('is the section "themes" with a heading, a "When to use" line and the code', async () => {
    const { root } = await render();
    const section = find(root, 'bx-styleguide-section > section#themes');

    expect(section.querySelector('h2')?.textContent?.trim()).toBe('Themes');
    expect(section.querySelector('.when')?.textContent?.trim().length).toBeGreaterThan(20);
    expect(section.querySelector('details pre code')?.textContent).toContain('bxThemeStage');
  });

  itStarter('shows one panel per theme with a heading and two stages, light and dark', async () => {
    const { root } = await render();
    const panels = Array.from(root.querySelectorAll('article.panel'));

    expect(panels.map(panel => panel.querySelector('h3')?.textContent?.trim())).toEqual([
      'Basic',
      'Indigo',
      'Terracotta',
      'Sunset',
    ]);

    for (const panel of panels) {
      const stages = Array.from(panel.querySelectorAll('.stage'));

      expect(stages.map(stage => stage.getAttribute('data-scheme'))).toEqual(['light', 'dark']);
      expect(stages.every(stage => stage.getAttribute('data-theme') !== null)).toBe(true);
    }
  });

  itStarter(
    'fills every stage with a heading, text, three buttons, a card with a chip, the logo and five swatches',
    async () => {
      const { root } = await render();
      const stages = Array.from(root.querySelectorAll('.stage'));

      expect(stages).toHaveLength(8);

      for (const stage of stages) {
        expect(stage.querySelector('h4.display')?.textContent?.trim().length).toBeGreaterThan(10);
        expect(stage.querySelector('p.text')?.textContent?.trim().length).toBeGreaterThan(20);
        expect(
          Array.from(stage.querySelectorAll('bx-button')).map(button =>
            button.getAttribute('data-variant'),
          ),
        ).toEqual(['primary', 'secondary', 'tertiary']);
        expect(stage.querySelector('bx-card bx-chip')).not.toBeNull();
        expect(stage.querySelector('bx-logo svg')?.getAttribute('role')).toBe('img');
        expect(
          Array.from(stage.querySelectorAll('.swatches li .role')).map(r => r.textContent),
        ).toEqual(['primary', 'secondary', 'tertiary', 'background', 'surface']);
      }
    },
  );

  itStarter(
    'shows the seeds and the background of the theme and scheme in the swatches of a stage',
    async () => {
      const { root } = await render();
      const indigo = STYLEGUIDE_DATA.presets.find(preset => preset.id === 'indigo');
      const dark = find(root, '.stage[data-theme="indigo"][data-scheme="dark"]');
      const codes = Array.from(dark.querySelectorAll('.swatches code')).map(
        code => code.textContent,
      );

      expect(codes).toEqual([
        indigo?.seed['primary'],
        indigo?.seed['secondary'],
        indigo?.seed['tertiary'],
        indigo?.schemes.dark['background']?.hex,
        indigo?.schemes.dark['surface']?.hex,
      ]);
      expect(codes[3]).not.toBe(indigo?.schemes.light['background']?.hex);
    },
  );

  itStarter('names every stage for assistive technology with theme and scheme', async () => {
    const { root } = await render();

    expect(
      find(root, '.stage[data-theme="sunset"][data-scheme="dark"]').getAttribute('aria-label'),
    ).toBe('Sunset, Dark scheme');
  });

  itStarter('marks the theme in use as pressed and no other', async () => {
    document.cookie = 'bx_theme=terracotta; Path=/';
    const { root } = await render();
    const buttons = Array.from(
      root.querySelectorAll<HTMLElement>('article.panel header bx-button button'),
    );

    expect(buttons.map(button => button.getAttribute('aria-pressed'))).toEqual([
      'false',
      'false',
      'true',
      'false',
    ]);
    expect(buttons[2]?.querySelector('bx-icon')).not.toBeNull();
    expect(root.querySelectorAll('article.panel header bx-button')).toHaveLength(4);
  });

  itStarter(
    'choosing a panel switches the theme of the page and remembers it; the stages keep their own theme',
    async () => {
      const { root, update } = await render();
      const stage = (): string | null =>
        find(root, '.stage[data-theme="basic"][data-scheme="light"]').style.getPropertyValue(
          '--bx-primary',
        );
      const before = stage();

      find(root, 'article.panel:nth-of-type(2) header bx-button button').click();
      await update();

      expect(document.documentElement.getAttribute('data-theme')).toBe('indigo');
      expect(TestBed.inject(ThemeService).theme()).toBe('indigo');
      expect(document.cookie).toContain('bx_theme=indigo');
      expect(
        Array.from(root.querySelectorAll('article.panel header bx-button button')).map(b =>
          b.getAttribute('aria-pressed'),
        ),
      ).toEqual(['false', 'true', 'false', 'false']);
      expect(stage()).toBe(before);
    },
  );

  itStarter('follows a theme chosen elsewhere, such as the switcher of the header', async () => {
    const { root, update } = await render();

    TestBed.inject(ThemeService).chooseTheme('sunset');
    await update();

    expect(
      Array.from(root.querySelectorAll('article.panel header bx-button button')).map(b =>
        b.getAttribute('aria-pressed'),
      ),
    ).toEqual(['false', 'false', 'false', 'true']);
  });

  it('follows the language', async () => {
    const { root } = await render('de');

    expect(find(root, 'section#themes h2').textContent.trim()).toBe('Themen');
    expect(find(root, 'article.panel header bx-button button').textContent).toContain(
      'Dieses Thema verwenden',
    );
  });
});
