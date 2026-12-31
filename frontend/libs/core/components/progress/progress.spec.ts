import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { find } from '../../testing/dom';
import { provideCoreTexts, useLanguage } from '../../testing/texts';

import { Progress } from './progress';

@Component({
  imports: [Progress],
  template: `<bx-progress label="Upload" [value]="value()" [max]="max()" />`,
})
class Host {
  public readonly value = signal<number | undefined>(65);
  public readonly max = signal(100);
}

async function render(): Promise<{ host: Host; root: HTMLElement; update: () => Promise<void> }> {
  TestBed.configureTestingModule({ providers: provideCoreTexts() });
  await useLanguage();
  const fixture = TestBed.createComponent(Host);

  fixture.detectChanges();

  return {
    host: fixture.componentInstance,
    root: fixture.nativeElement as HTMLElement,
    update: async () => {
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
    },
  };
}

describe('Progress', () => {
  it('is the native progress element, named by its visible label, with value, maximum and value text', async () => {
    const { root } = await render();
    const bar = find<HTMLProgressElement>(root, 'progress');

    expect(bar.getAttribute('aria-labelledby')).toBe(find(root, '.label').id);
    expect(find(root, '.label').textContent).toBe('Upload');
    expect(bar.value).toBe(65);
    expect(bar.max).toBe(100);
    expect(bar.getAttribute('aria-valuetext')).toBe('65%');
    expect(find(root, '.value').textContent).toBe('65%');
  });

  it('shows the value as text in the language, with the space that German puts before the sign', async () => {
    const { root, update } = await render();

    await useLanguage('de');
    await update();

    expect(find(root, 'progress').getAttribute('aria-valuetext')).toBe('65\u00A0%');
    expect(find(root, '.value').textContent).toBe('65\u00A0%');
  });

  it('works with another maximum and keeps the text between 0 and 100 percent', async () => {
    const { host, root, update } = await render();

    host.max.set(20);
    host.value.set(5);
    await update();
    expect(find<HTMLProgressElement>(root, 'progress').max).toBe(20);
    expect(find(root, '.value').textContent).toBe('25%');

    host.value.set(50);
    await update();
    expect(find(root, '.value').textContent).toBe('100%');

    host.value.set(-3);
    await update();
    expect(find(root, '.value').textContent).toBe('0%');
  });

  it('is indeterminate without a value: no value attribute, "In progress" as text, marked on the host', async () => {
    const { host, root, update } = await render();

    host.value.set(undefined);
    await update();
    const bar = find<HTMLProgressElement>(root, 'progress');

    expect(bar.hasAttribute('value')).toBe(false);
    expect(bar.getAttribute('aria-valuetext')).toBe('In progress');
    expect(find(root, '.value').textContent).toBe('In progress');
    expect(find(root, 'bx-progress').hasAttribute('data-indeterminate')).toBe(true);
  });

  it('gives two bars two different label ids', async () => {
    @Component({
      imports: [Progress],
      template: `<bx-progress label="Upload" [value]="1" /><bx-progress label="Upload" [value]="2" />`,
    })
    class Two {}

    TestBed.configureTestingModule({ providers: provideCoreTexts() });
    const fixture = TestBed.createComponent(Two);

    await fixture.whenStable();
    fixture.detectChanges();
    const ids = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('.label')).map(
      label => label.id,
    );

    expect(new Set(ids).size).toBe(2);
  });
});
