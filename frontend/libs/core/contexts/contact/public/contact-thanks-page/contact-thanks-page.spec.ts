import { DOCUMENT } from '@angular/common';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { SITE_NAME } from '@basic/templates';

import { find } from '../../../../testing/dom';
import { settle } from '../../../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../../../testing/texts';
import { type ContactSent, ContactSentStore } from '../contact-sent';

import { ContactThanksPage } from './contact-thanks-page';

describe('ContactThanksPage', () => {
  const SENT: ContactSent = {
    fields: [
      { label: 'contact.form.name', value: 'Jo <b>Visitor</b>' },
      { label: 'contact.form.email', value: 'jo@example.org' },
      { label: 'contact.form.message', value: 'First line\n<script>alert(1)</script>\nThird line' },
    ],
    sentAt: Date.UTC(2026, 10, 4, 9, 30),
  };

  async function render(lang: 'en' | 'de', sent: ContactSent | null = null): Promise<HTMLElement> {
    TestBed.configureTestingModule({
      providers: [
        provideCoreTexts(),
        provideRouter([]),
        { provide: SITE_NAME, useValue: 'Ada Studio' },
      ],
    });
    await useLanguage(lang);

    if (sent !== null) {
      TestBed.inject(ContactSentStore).hand(sent);
    }

    const fixture = TestBed.createComponent(ContactThanksPage);

    await settle(fixture);

    return fixture.nativeElement as HTMLElement;
  }

  it('says thanks in a heading that can take the focus, confirms in a live region and leads home', async () => {
    const root = await render('en');
    const heading = find(root, 'h1');

    expect(heading.textContent).toBe('Thank you!');
    expect(heading.getAttribute('tabindex')).toBe('-1');
    expect(find(root, '[role="status"]').textContent).toContain('Your message has been sent.');
    expect(find(root, 'a').getAttribute('href')).toBe('/en');
    expect(root.querySelector('.confirmation bx-icon svg')).not.toBeNull();
    // a page load does not move the focus; only the form's navigation does (see the component)
    expect(document.activeElement).not.toBe(heading);
  });

  it('is translated', async () => {
    const root = await render('de');

    expect(find(root, 'h1').textContent).toBe('Vielen Dank!');
    expect(find(root, 'a').getAttribute('href')).toBe('/de');
  });

  it('shows no summary and no print button without entries handed over (reload, direct visit, no-JS path)', async () => {
    const root = await render('en');

    expect(root.querySelector('.summary')).toBeNull();
    expect(root.querySelector('button')).toBeNull();
    expect(root.querySelector('.thanks')?.classList.contains('sent')).toBe(false);
  });

  it('after a send shows what was sent under the form labels, as text only, and takes the entries once', async () => {
    const root = await render('en', SENT);
    const summary = find(root, 'section.summary');
    const rows = Array.from(summary.querySelectorAll('dl > div'), row => [
      row.querySelector('dt')?.textContent.trim(),
      row.querySelector('dd')?.textContent,
    ]);

    expect(find(summary, 'h2').textContent).toBe('Your request');
    expect(summary.getAttribute('aria-labelledby')).toBe(find(summary, 'h2').id);
    expect(rows.map(([label]) => label)).toEqual([
      'Website',
      'Sent on',
      'Name',
      'E-mail address',
      'Message',
    ]);
    expect(rows[0]?.[1]).toBe('Ada Studio');
    expect(rows[1]?.[1]).toMatch(/4 November 2026/);
    // escaped: the markup of the input is text, no element of it exists; the line breaks stay
    expect(rows[2]?.[1]).toBe('Jo <b>Visitor</b>');
    expect(rows[4]?.[1]).toBe('First line\n<script>alert(1)</script>\nThird line');
    expect(summary.querySelector('b, script')).toBeNull();
    expect(summary.querySelector('.consent')).toBeNull();
    expect(rows).toHaveLength(5);
    expect(root.querySelector('.thanks')?.classList.contains('sent')).toBe(true);
    // gone once shown: a later visit of the page finds nothing
    expect(TestBed.inject(ContactSentStore).take()).toBeNull();
  });

  it('keeps confirmation, actions and summary together in reading order', async () => {
    const root = await render('de', {
      ...SENT,
      fields: [
        ...SENT.fields.slice(0, 2),
        { label: 'contact.summary.subject', value: 'Eine Frage' },
        ...SENT.fields.slice(2),
      ],
    });

    // the head (confirmation) comes first, then the actions and the summary in one column
    expect(find(root, 'bx-page-head + article.thanks')).toBe(find(root, 'article.thanks'));
    expect(Array.from(root.querySelectorAll('.content > *'), element => element.className)).toEqual(
      ['actions', 'summary'],
    );
    expect(Array.from(root.querySelectorAll('.actions > *'), element => element.tagName)).toEqual([
      'A',
      'BX-BUTTON',
    ]);
    expect(Array.from(root.querySelectorAll('.fields dt'), label => label.textContent)).toEqual([
      'Name',
      'E-Mail-Adresse',
      'Betreff',
      'Nachricht',
    ]);
    expect(root.querySelectorAll('.metadata dt')).toHaveLength(2);
    expect(root.querySelector('.summary .consent')).toBeNull();
  });

  it('omits the subject row when the form handed over no subject', async () => {
    const root = await render('de', SENT);

    expect(
      Array.from(root.querySelectorAll('.summary dt'), label => label.textContent),
    ).not.toContain('Betreff');
  });

  it('keeps long values and message paragraphs intact as text', async () => {
    const message = 'First paragraph\n\n' + 'Unbroken'.repeat(300) + '\nLast line';
    const root = await render('en', {
      ...SENT,
      fields: [
        { label: 'contact.form.name', value: 'A long name '.repeat(15) },
        { label: 'contact.form.email', value: 'long'.repeat(50) + '@example.org' },
        { label: 'contact.form.message', value: message },
      ],
    });
    const values = root.querySelectorAll('.fields dd');

    expect(values[0]?.textContent).toBe('A long name '.repeat(15));
    expect(values[1]?.textContent).toBe('long'.repeat(50) + '@example.org');
    expect(values[2]?.textContent).toBe(message);
  });

  it('prints with a real button that opens the print dialog', async () => {
    const root = await render('en', SENT);
    const print = jest.fn();

    Object.defineProperty(TestBed.inject(DOCUMENT).defaultView, 'print', {
      configurable: true,
      value: print,
    });
    const button = find<HTMLButtonElement>(root, 'bx-button button');

    expect(button.type).toBe('button');
    expect(button.textContent.trim()).toBe('Print');
    button.click();
    expect(print).toHaveBeenCalledTimes(1);
  });

  it('labels the summary in the language of the page', async () => {
    const root = await render('de', SENT);

    expect(find(root, '.summary h2').textContent).toBe('Ihre Anfrage');
    expect(
      Array.from(root.querySelectorAll('.summary dt'), label => label.textContent.trim()),
    ).toEqual(['Website', 'Gesendet am', 'Name', 'E-Mail-Adresse', 'Nachricht']);
    expect(find(root, 'bx-button').textContent.trim()).toBe('Drucken');
  });
});
