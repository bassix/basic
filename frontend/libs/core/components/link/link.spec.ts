import { TestBed } from '@angular/core/testing';
import { provideTransloco } from '@jsverse/transloco';

import { Link } from './link';

function render(inputs: Record<string, unknown> = {}): HTMLAnchorElement {
  TestBed.configureTestingModule({
    providers: [provideTransloco({ config: { availableLangs: ['en'], defaultLang: 'en' } })],
  });
  const fixture = TestBed.createComponent(Link);

  fixture.componentRef.setInput('href', '/en/privacy');

  for (const [name, value] of Object.entries(inputs)) {
    fixture.componentRef.setInput(name, value);
  }

  fixture.detectChanges();

  const link = (fixture.nativeElement as HTMLElement).querySelector('a');

  if (!link) {
    throw new Error('no link rendered');
  }

  return link;
}

describe('Link', () => {
  it('is a native link with the given address, in the same tab, reachable by keyboard', () => {
    const link = render();

    expect(link.getAttribute('href')).toBe('/en/privacy');
    expect(link.getAttribute('target')).toBeNull();
    expect(link.getAttribute('rel')).toBeNull();
    expect(link.tabIndex).toBe(0);
    expect(link.querySelector('svg')).toBeNull();
  });

  it('opens an external link in a new tab safely, shows the icon and says so to screen readers', () => {
    const link = render({ external: true });

    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(link.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    expect(link.textContent).toContain('link.external');
  });

  it('marks the link to the current page with aria-current', () => {
    expect(render({ current: true }).getAttribute('aria-current')).toBe('page');
  });

  it('carries no aria-current on a link to another page', () => {
    expect(render().getAttribute('aria-current')).toBeNull();
  });
});
