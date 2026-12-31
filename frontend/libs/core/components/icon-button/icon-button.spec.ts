import { TestBed } from '@angular/core/testing';
import { provideTransloco } from '@jsverse/transloco';

import { find } from '../../testing/dom';

import { IconButton } from './icon-button';

function render(inputs: Record<string, unknown> = {}): HTMLButtonElement {
  TestBed.configureTestingModule({
    providers: [provideTransloco({ config: { availableLangs: ['en'], defaultLang: 'en' } })],
  });
  const fixture = TestBed.createComponent(IconButton);

  fixture.componentRef.setInput('icon', 'delete');
  fixture.componentRef.setInput('label', 'Delete item');

  for (const [name, value] of Object.entries(inputs)) {
    fixture.componentRef.setInput(name, value);
  }

  fixture.detectChanges();

  const button = (fixture.nativeElement as HTMLElement).querySelector('button');

  if (!button) {
    throw new Error('no button rendered');
  }

  return button;
}

describe('IconButton', () => {
  it('opts into the round neutral image control on the nested button wrapper', () => {
    const button = render({ onImage: true, size: 'lg' });
    expect(button.closest('bx-button')?.getAttribute('data-on-image')).toBe('true');
    expect(button.closest('bx-button')?.getAttribute('data-size')).toBe('lg');
    expect(button.getAttribute('aria-label')).toBe('Delete item');
  });
  it('forwards a composite control’s tab order to the native button before browser effects', () => {
    const button = render({ tabIndex: -1, expanded: true });
    expect(button.tabIndex).toBe(-1);
    expect(button.getAttribute('aria-expanded')).toBe('true');
  });
  it('opts into the touch target mode on its button wrapper', () => {
    const fixture = TestBed.createComponent(IconButton);
    fixture.componentRef.setInput('icon', 'refresh');
    fixture.componentRef.setInput('label', 'Refresh');
    fixture.componentRef.setInput('touch', true);
    fixture.detectChanges();
    expect(
      (fixture.nativeElement as HTMLElement).querySelector('bx-button')?.getAttribute('data-touch'),
    ).toBe('true');
  });

  it('is a native button named by the label, with a decorative icon and no visible text', () => {
    const button = render();

    expect(button.getAttribute('aria-label')).toBe('Delete item');
    expect(button.textContent.trim()).toBe('');
    expect(button.querySelectorAll('svg')).toHaveLength(1);
    expect(button.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(button.type).toBe('button');
  });

  it('keeps the name when the label changes', () => {
    expect(render({ label: 'Remove' }).getAttribute('aria-label')).toBe('Remove');
  });

  it('uses the native disabled attribute', () => {
    expect(render({ disabled: true }).disabled).toBe(true);
  });

  it.each([true, false, undefined])(
    'forwards toggle state %s, omitting it for ordinary controls',
    pressed => {
      expect(render({ pressed }).getAttribute('aria-pressed')).toBe(
        pressed === undefined ? null : String(pressed),
      );
    },
  );

  it('passes the variant on to the button', () => {
    TestBed.configureTestingModule({
      providers: [provideTransloco({ config: { availableLangs: ['en'], defaultLang: 'en' } })],
    });
    const fixture = TestBed.createComponent(IconButton);

    fixture.componentRef.setInput('icon', 'add');
    fixture.componentRef.setInput('label', 'Add item');
    fixture.componentRef.setInput('variant', 'danger');
    fixture.detectChanges();

    expect(
      find(fixture.nativeElement as HTMLElement, 'bx-button').getAttribute('data-variant'),
    ).toBe('danger');
  });
});
