import { TestBed } from '@angular/core/testing';
import { provideTransloco, TranslocoService } from '@jsverse/transloco';

import { StarterDiagram } from './starter-diagram';

const LABELS = {
  starter: 'Starter',
  first: ['Version 1', 'your start'],
  second: ['Version 2', 'skip it'],
  third: ['Version 3', 'fixes'],
  own: 'Your project',
  create: ['Create', 'a name'],
  grow: ['Build', '<b>pages</b>'],
  update: ['Update', 'check first'],
  keep: ['Yours', 'stays as it is'],
} as const;

describe('StarterDiagram', () => {
  function render(): HTMLElement {
    TestBed.configureTestingModule({
      providers: [provideTransloco({ config: { availableLangs: ['en'], defaultLang: 'en' } })],
    });
    TestBed.inject(TranslocoService).setTranslation(
      { starter: { asText: 'This picture as text' } },
      'en',
    );
    const fixture = TestBed.createComponent(StarterDiagram);
    fixture.componentRef.setInput('name', 'project');
    fixture.componentRef.setInput('labels', LABELS);
    fixture.componentRef.setInput('alt', 'Your project follows the versions. You may skip one.');
    fixture.componentRef.setInput('caption', 'You decide.');
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('hides the drawing from a screen reader, which reads the text below it', () => {
    const root = render();

    expect(root.querySelector('.diagram')?.getAttribute('aria-hidden')).toBe('true');
    expect(
      Array.from(root.querySelectorAll('.diagram > svg'), svg => svg.getAttribute('class')),
    ).toEqual(['wide', 'narrow']);
    expect(root.querySelectorAll('svg')).toHaveLength(2);
  });

  it('offers its content as a list of sentences below the caption, closed at first', () => {
    const root = render();
    const details = root.querySelector('details');

    expect(root.querySelector('figcaption')?.textContent).toBe('You decide.');
    expect(details?.open).toBe(false);
    expect(details?.querySelector('summary')?.textContent).toBe('This picture as text');
    expect(Array.from(details?.querySelectorAll('li') ?? [], item => item.textContent)).toEqual([
      'Your project follows the versions.',
      'You may skip one.',
    ]);
  });

  it('writes labels as text, never as markup', () => {
    const root = render();
    const words = Array.from(root.querySelectorAll('.narrow text'), text =>
      text.textContent?.trim(),
    );

    expect(words).toContain('Version 1');
    expect(words).toContain('<b>pages</b>');
    expect(root.querySelector('b')).toBeNull();
  });
});
