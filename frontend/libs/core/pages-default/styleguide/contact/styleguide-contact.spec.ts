import { Component } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideTranslocoScope } from '@jsverse/transloco';

import { find, frame } from '../../../testing/dom';
import { provideCoreTexts, useLanguage } from '../../../testing/texts';
import { STYLEGUIDE_SCOPE } from '../styleguide-texts';

import { StyleguideContact } from './styleguide-contact';

/** The sections this part renders. */
const CONTACT_SECTIONS = [{ anchor: 'contact' }] as const;

@Component({
  imports: [StyleguideContact],
  providers: [provideTranslocoScope(STYLEGUIDE_SCOPE)],
  template: '<bx-styleguide-contact />',
})
class Host {}

interface Rendered {
  fixture: ComponentFixture<Host>;
  root: HTMLElement;
  update: () => Promise<void>;
}

// no HttpClient is provided: a request from the guide would fail the spec at once
async function render(): Promise<Rendered> {
  TestBed.configureTestingModule({ providers: provideCoreTexts() });
  await useLanguage();
  const fixture = TestBed.createComponent(Host);
  const update = async (): Promise<void> => {
    fixture.detectChanges();
    await fixture.whenStable();
    await frame();
    fixture.detectChanges();
  };

  await update();
  await update();

  return { fixture, root: fixture.nativeElement as HTMLElement, update };
}

describe('StyleguideContact', () => {
  it('has a heading, a "When to use" line, an example, collapsible code and a keyboard list', async () => {
    const { root } = await render();
    const section = find(root, `bx-styleguide-section > section#${CONTACT_SECTIONS[0].anchor}`);

    expect(section.querySelector('h2')?.textContent.trim()).toBe('Contact link');
    expect(section.querySelector('.when')?.textContent.trim().length).toBeGreaterThan(20);
    const code = find(section, 'details pre code').textContent;

    expect(code.match(/<bx-public-contacts \/>/g)).toHaveLength(1);
    expect(code.match(/<bx-contact-link kind="email" linkStyle="plain" \/>/g)).toHaveLength(1);
    expect(section.querySelectorAll('bx-styleguide-notes li').length).toBeGreaterThanOrEqual(3);
    expect(root.textContent).not.toMatch(/styleguide\.[a-z]|contact\.[a-z]+\./);
  });

  it('shows the four kinds decoded from made-up values, without a click and without a request', async () => {
    const { root } = await render();
    const links = Array.from(root.querySelectorAll('[data-testid="contact-default"] a'));

    expect(links.map(link => [link.getAttribute('href'), link.textContent.trim()])).toEqual([
      ['mailto:info@example.com', 'info@example.com'],
      ['tel:+000000000000', '+00 000 000 0000'],
      ['tel:+000000000001', '+00 000 000 0001'],
      ['https://wa.me/000000000002', '+00 000 000 0002'],
    ]);
    expect(Array.from(root.querySelectorAll('.row .channel'), label => label.textContent)).toEqual([
      'E-mail',
      'Phone',
      'Mobile',
      'WhatsApp',
    ]);
    expect(links[0]?.getAttribute('aria-label')).toBe('Send e-mail to info@example.com');
    expect(links[3]?.querySelector('bx-icon svg')?.getAttribute('aria-label')).toBe('WhatsApp');
    expect(root.querySelectorAll('bx-public-contacts .detail')).toHaveLength(4);
    expect(root.querySelector('button')).toBeNull();
  });

  it('shows the note for visitors without JavaScript', async () => {
    const { root } = await render();

    expect(root.textContent).toContain('Contact details require JavaScript.');
  });

  it('shows plain contact ways with an icon and a separate list item on a shared dark surface', async () => {
    const { root } = await render();
    const list = find(root, '[data-testid="contact-plain"]');
    const items = Array.from(list.querySelectorAll('li'));

    expect(list.getAttribute('data-surface')).toBe('band-dark');
    expect(items).toHaveLength(2);
    for (const item of items) {
      expect(find(item, 'a').className).toBe('link plain');
      expect(find(item, ':scope > bx-icon svg').getAttribute('aria-hidden')).toBe('true');
    }
  });
});
