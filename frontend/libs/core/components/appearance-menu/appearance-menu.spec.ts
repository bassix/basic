import { readFileSync } from 'node:fs';

import { Component } from '@angular/core';
import {
  type ComponentFixture,
  DeferBlockBehavior,
  DeferBlockState,
  TestBed,
} from '@angular/core/testing';
import { provideTransloco, TranslocoService } from '@jsverse/transloco';
import axe from 'axe-core';
import { firstValueFrom } from 'rxjs';

import { CoreTexts } from '../../testing/core-texts';
import { find } from '../../testing/dom';
import { settle } from '../../testing/settle';
import { itStarter } from '../../testing/starter-themes';
import { ICON_PATHS } from '../icon/icons';
import { SCHEME_COOKIE } from '../theme-toggle/scheme';
import { THEME_COOKIE } from '../theme-toggle/theme';
import { SCHEME_PIN } from '../theme-toggle/theme-service';

import { AppearanceMenu } from './appearance-menu';

@Component({
  imports: [AppearanceMenu],
  template: `<bx-appearance-menu><span appearance-label>Project appearance</span><span appearance-icon aria-hidden="true">◐</span></bx-appearance-menu>`,
})
class SlottedAppearance {}

async function render(
  deferBlockBehavior = DeferBlockBehavior.Playthrough,
): Promise<{ fixture: ComponentFixture<AppearanceMenu>; root: HTMLElement }> {
  TestBed.configureTestingModule({
    deferBlockBehavior,
    providers: [
      provideTransloco({
        config: { availableLangs: ['en'], defaultLang: 'en' },
        loader: CoreTexts,
      }),
    ],
  });
  await firstValueFrom(TestBed.inject(TranslocoService).load('en'));
  const fixture = TestBed.createComponent(AppearanceMenu);

  await settle(fixture);
  document.body.append(fixture.nativeElement as HTMLElement);

  return { fixture, root: fixture.nativeElement as HTMLElement };
}

const items = (root: HTMLElement): HTMLButtonElement[] =>
  Array.from(root.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]'));
const named = (root: HTMLElement, name: string): HTMLButtonElement => {
  const found = items(root).find(item => item.textContent.trim() === name);

  if (found === undefined) {
    throw new Error(`no item "${name}"`);
  }

  return found;
};
const checked = (root: HTMLElement): string[] =>
  items(root)
    .filter(item => item.getAttribute('aria-checked') === 'true')
    .map(item => item.textContent.trim());

afterEach(() => {
  document.body.replaceChildren();
  document.cookie = `${THEME_COOKIE}=; Path=/; Max-Age=0`;
  document.cookie = `${SCHEME_COOKIE}=; Path=/; Max-Age=0`;
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.removeAttribute('data-scheme');
  document.documentElement.removeAttribute('style');
});

describe('AppearanceMenu', () => {
  it('lets a replacement supply its own label and icon slots', async () => {
    await render();
    const fixture = TestBed.createComponent(SlottedAppearance);
    await settle(fixture);
    const root = fixture.nativeElement as HTMLElement;
    expect(find(root, 'button.trigger .label').textContent).toBe('Project appearance');
    expect(find(root, 'button.trigger [appearance-icon]').textContent).toBe('◐');
    expect(root.querySelector('button.trigger bx-icon')).toBeNull();
  });

  it('accepts trigger label, icon and visible text inputs', async () => {
    const { fixture, root } = await render();
    fixture.componentRef.setInput('label', 'Project palette');
    fixture.componentRef.setInput('icon', 'language');
    fixture.componentRef.setInput('text', 'Theme');
    await settle(fixture);
    expect(find(root, '.label').textContent).toBe('Project palette');
    expect(find(root, '.text').textContent).toBe('Theme');
    expect(find(root, 'button.trigger bx-icon path').getAttribute('d')).toBe(ICON_PATHS.language);
  });

  it('renders nothing when the scheme is pinned', async () => {
    TestBed.configureTestingModule({ providers: [{ provide: SCHEME_PIN, useValue: 'light' }] });
    const { root } = await render();
    expect(root.querySelector('button, [role="menu"]')).toBeNull();
  });
  it('is a menu button named "Appearance" with the palette icon and no visible text', async () => {
    const { root } = await render();
    const button = find<HTMLButtonElement>(root, 'button.trigger');

    expect(button.getAttribute('aria-haspopup')).toBe('menu');
    expect(find(root, '.label').textContent).toBe('Appearance');
    expect(root.querySelector('.text')).toBeNull();
  });

  it('lets the visitor dismiss pending options and reach recovery on the next open', async () => {
    const { fixture, root } = await render(DeferBlockBehavior.Manual);
    const trigger = find<HTMLButtonElement>(root, 'button.trigger');
    trigger.focus();
    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp' }));
    await settle(fixture);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const menu = find(root, '[role="menu"]');
    expect(menu.getAttribute('aria-busy')).toBe('true');
    const [options] = await fixture.getDeferBlocks();
    const status = find(root, '[role="status"]');
    expect(status.closest('bx-menu-button')).toBeNull();
    expect(status.textContent).toBe('');
    await options?.render(DeferBlockState.Loading);
    await settle(fixture);
    expect(menu.getAttribute('aria-busy')).toBe('true');
    const loading = find(menu, ':scope > [role="presentation"][aria-hidden="true"]');
    expect(loading.textContent?.trim()).toBe('Loading');
    expect(loading.hidden).toBe(false);
    const styles = readFileSync(
      'libs/core/components/appearance-menu/appearance-menu.scss',
      'utf8',
    );
    const row = /\[role='presentation'\]\s*\{([^}]+)\}/.exec(styles)?.[1] ?? '';
    expect(row).toContain(
      '@apply flex min-h-10 items-center px-3 text-left text-label text-on-surface',
    );
    expect(menu.children).toHaveLength(1);
    const audit = await axe.run(menu, { runOnly: ['aria-required-children'] });
    expect(audit.violations).toEqual([]);
    expect(menu.querySelector('[role="status"]')).toBeNull();
    expect(root.querySelectorAll('[role="status"]')).toHaveLength(1);
    expect(status.textContent).toBe('Loading');
    expect(document.activeElement).toBe(trigger);
    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await settle(fixture);
    expect(menu.hasAttribute('aria-busy')).toBe(false);
    expect(status.textContent).toBe('');
    await options?.render(DeferBlockState.Error);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
    trigger.click();
    await settle(fixture);
    expect(menu.hasAttribute('aria-busy')).toBe(false);
    const reload = find(root, '[role="menuitem"]');
    expect(reload.textContent).toContain('Reload page');
    expect(document.activeElement).toBe(reload);
  });

  async function opened() {
    const result = await render();
    expect(items(result.root)).toHaveLength(0);
    find<HTMLButtonElement>(result.root, 'button.trigger').click();
    await settle(result.fixture);
    expect(find(result.root, '[role="menu"]').hasAttribute('aria-busy')).toBe(false);
    expect(document.activeElement).toBe(items(result.root)[0]);
    return result;
  }

  itStarter(
    'has a scheme group (System, Light, Dark) and a theme group with swatches and names',
    async () => {
      const { root } = await opened();
      const groups = Array.from(root.querySelectorAll('[role="group"]'));

      expect(groups).toHaveLength(2);
      expect(
        groups.map(
          group =>
            document.getElementById(group.getAttribute('aria-labelledby') ?? '')?.textContent,
        ),
      ).toEqual(['Colour scheme', 'Theme']);
      expect(
        Array.from(groups[0]?.querySelectorAll('[role="menuitemradio"]') ?? []).map(i =>
          i.textContent.trim(),
        ),
      ).toEqual(['System', 'Light', 'Dark']);
      expect(
        Array.from(groups[1]?.querySelectorAll('[role="menuitemradio"]') ?? []).map(i =>
          i.textContent.trim(),
        ),
      ).toEqual(['Basic', 'Indigo', 'Terracotta', 'Sunset']);
      expect(root.querySelectorAll('.swatch')).toHaveLength(8);
    },
  );

  itStarter('starts with System and the default theme checked', async () => {
    const { root } = await opened();

    expect(checked(root)).toEqual(['System', 'Basic']);
  });

  itStarter(
    'applies a scheme, remembers it, clears the cookie for System and moves the check',
    async () => {
      const { fixture, root } = await opened();

      named(root, 'Dark').click();
      await settle(fixture);

      expect(document.documentElement.getAttribute('data-scheme')).toBe('dark');
      expect(document.cookie).toContain(`${SCHEME_COOKIE}=dark`);
      expect(checked(root)).toEqual(['Dark', 'Basic']);

      named(root, 'System').click();
      await settle(fixture);

      expect(document.cookie).not.toContain(SCHEME_COOKIE);
      expect(checked(root)).toEqual(['System', 'Basic']);
    },
  );

  itStarter('applies a theme, remembers it and moves the check', async () => {
    const { fixture, root } = await opened();

    named(root, 'Indigo').click();
    await settle(fixture);

    expect(document.documentElement.getAttribute('data-theme')).toBe('indigo');
    expect(document.cookie).toContain(`${THEME_COOKIE}=indigo`);
    expect(checked(root)).toEqual(['System', 'Indigo']);
  });

  it('closes after a choice and gives focus back to the button', async () => {
    const { fixture, root } = await render();
    const button = find<HTMLButtonElement>(root, 'button.trigger');

    button.click();
    await settle(fixture);
    named(root, 'Light').click();
    await settle(fixture);

    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(button);
  });
});
