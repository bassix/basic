import { Component, input } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { type SchemeName } from '@basic/basics';

import { itStarter } from '../../../testing/starter-themes';
import { STYLEGUIDE_DATA, presetOf, themeVariables } from '../styleguide-data';

import { ThemeStage } from './theme-stage';

@Component({
  imports: [ThemeStage],
  template: '<div [bxThemeStage]="theme()" [bxThemeScheme]="scheme()"></div>',
})
class Host {
  public readonly theme = input('indigo');
  public readonly scheme = input<SchemeName>('dark');
}

function stage(theme: string, scheme: SchemeName): HTMLElement {
  const fixture = TestBed.createComponent(Host);

  fixture.componentRef.setInput('theme', theme);
  fixture.componentRef.setInput('scheme', scheme);
  fixture.detectChanges();

  return (fixture.nativeElement as HTMLElement).querySelector('div') as HTMLElement;
}

describe('ThemeStage', () => {
  itStarter('marks the host with its theme and scheme', () => {
    const element = stage('terracotta', 'light');

    expect(element.getAttribute('data-theme')).toBe('terracotta');
    expect(element.getAttribute('data-scheme')).toBe('light');
  });

  it.each(
    STYLEGUIDE_DATA.presets.flatMap(p => (['light', 'dark'] as const).map(s => [p.id, s] as const)),
  )('sets every role variable of %s %s on the host', (theme, scheme) => {
    const element = stage(theme, scheme);
    const variables = Object.entries(themeVariables(presetOf(theme), scheme));

    expect(variables.length).toBeGreaterThan(60);

    for (const [name, hex] of variables) {
      expect({ name, value: element.style.getPropertyValue(name) }).toEqual({ name, value: hex });
    }
  });

  itStarter('paints the background and the text of the theme and sets the color scheme', () => {
    const element = stage('sunset', 'dark');

    expect(element.style.getPropertyValue('background-color')).toBe('var(--bx-background)');
    expect(element.style.getPropertyValue('color')).toBe('var(--bx-on-background)');
    expect(element.style.getPropertyValue('color-scheme')).toBe('dark');
  });

  itStarter('follows a changed theme and scheme', () => {
    const fixture = TestBed.createComponent(Host);

    fixture.detectChanges();
    const element = (fixture.nativeElement as HTMLElement).querySelector('div') as HTMLElement;
    const before = element.style.getPropertyValue('--bx-primary');

    fixture.componentRef.setInput('theme', 'sunset');
    fixture.componentRef.setInput('scheme', 'light');
    fixture.detectChanges();

    expect(element.getAttribute('data-theme')).toBe('sunset');
    expect(element.style.getPropertyValue('--bx-primary')).not.toBe(before);
    expect(element.style.getPropertyValue('--bx-primary')).toBe(
      presetOf('sunset').schemes.light['primary']?.hex,
    );
  });

  it('fails loudly for a theme that the token data does not know', () => {
    expect(() => stage('missing', 'light')).toThrow('missing');
  });
});
