import { TestBed } from '@angular/core/testing';
import { provideTransloco } from '@jsverse/transloco';

import { StyleguideNotes } from './styleguide-notes';

describe('StyleguideNotes', () => {
  function render(keys: string[]): HTMLElement {
    TestBed.configureTestingModule({
      providers: [provideTransloco({ config: { availableLangs: ['en'], defaultLang: 'en' } })],
    });
    const fixture = TestBed.createComponent(StyleguideNotes);

    fixture.componentRef.setInput('keys', keys);
    fixture.detectChanges();

    return fixture.nativeElement as HTMLElement;
  }

  it('shows the heading and one list item per key, in order', () => {
    const root = render(['a.first', 'a.second', 'a.third']);

    expect(root.querySelector('h3')?.textContent).toContain('styleguide.notes.title');
    expect(Array.from(root.querySelectorAll('li')).map(item => item.textContent)).toEqual([
      'a.first',
      'a.second',
      'a.third',
    ]);
  });

  it('renders an empty list for no keys', () => {
    expect(render([]).querySelectorAll('li')).toHaveLength(0);
  });
});
