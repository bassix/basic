import { TestBed } from '@angular/core/testing';

import { provideCoreTexts, useLanguage } from '../../testing/texts';

import { MailPreview } from './mail-preview';

describe('MailPreview', () => {
  beforeEach(async () => {
    TestBed.configureTestingModule({ providers: [provideCoreTexts()] });
    await useLanguage();
  });

  it('defaults to paired panes and exposes stack without changing the sandbox or content order', () => {
    const fixture = TestBed.createComponent(MailPreview);
    for (const [name, value] of Object.entries({
      html: '<p>Mail</p>',
      text: 'Mail',
      htmlHeading: 'HTML',
      textHeading: 'Text',
    }))
      fixture.componentRef.setInput(name, value);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.getAttribute('data-layout')).toBe('pair');
    fixture.componentRef.setInput('layout', 'stack');
    fixture.detectChanges();
    expect(root.getAttribute('data-layout')).toBe('stack');
    expect(root.querySelector('.previews > :first-child iframe')?.getAttribute('sandbox')).toBe('');
    expect(root.querySelector('.previews > :last-child pre')?.textContent).toBe('Mail');
  });

  it('switches the rendered scheme, fits the chosen width and escapes the optional inbox line', () => {
    const fixture = TestBed.createComponent(MailPreview);
    const html =
      '<html><head><style>@media (prefers-color-scheme: dark) {body {background: black}}</style></head><body>Mail</body></html>';
    for (const [key, value] of Object.entries({
      html,
      text: 'Mail',
      htmlHeading: 'Mail',
      textHeading: '',
    }))
      fixture.componentRef.setInput(key, value);
    fixture.componentRef.setInput('inbox', {
      subject: '<img src=x>',
      previewText: '<script>unsafe</script>',
    });
    fixture.componentRef.setInput('scheme', 'dark');
    fixture.componentRef.setInput('width', 'narrow');
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('iframe')?.srcdoc).toContain('@media all');
    expect(root.getAttribute('data-width')).toBe('narrow');
    expect(root.querySelector('.inbox-line')?.textContent).toContain('<img src=x>');
    expect(root.querySelector('.inbox-line img, .inbox-line script')).toBeNull();
    expect(root.querySelector('.plain-text')).toBeNull();
    fixture.componentRef.setInput('scheme', 'light');
    fixture.componentRef.setInput('width', 'wide');
    fixture.componentRef.setInput('inbox', { subject: '', previewText: '' });
    fixture.detectChanges();
    expect(root.querySelector('iframe')?.srcdoc).toContain('@media not all');
    expect(root.getAttribute('data-width')).toBe('wide');
    expect(root.querySelector('.inbox-line')?.textContent).toContain('No subject yet');
    expect(root.querySelectorAll('iframe[aria-hidden="true"]')).toHaveLength(1);
    const probe = root.querySelector('iframe[aria-hidden="true"]');
    fixture.componentRef.setInput('width', 'narrow');
    fixture.detectChanges();
    expect(probe?.isConnected).toBe(false);
    expect(root.querySelectorAll('iframe[aria-hidden="true"]')).toHaveLength(1);
    expect(fixture.componentInstance.html()).toBe(html);
  });
  it('presents both message formats with translated headings and an isolated frame', async () => {
    const fixture = TestBed.createComponent(MailPreview);
    fixture.componentRef.setInput('html', '<html><head></head><body>HTML body</body></html>');
    fixture.componentRef.setInput('text', '<strong>plain text</strong>');
    fixture.componentRef.setInput('htmlHeading', 'HTML email');
    fixture.componentRef.setInput('textHeading', 'Plain-text email');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    const frame = root.querySelector<HTMLIFrameElement>('[data-testid="email-frame"]');
    const text = root.querySelector<HTMLElement>('[data-testid="email-text"]');

    expect(root.textContent).toContain('HTML email');
    expect(root.textContent).toContain('Plain-text email');
    expect(frame?.getAttribute('sandbox')).toBe('');
    expect(frame?.getAttribute('title')).toBe('HTML email');
    expect(frame?.srcdoc).toContain('HTML body');
    expect(text?.textContent).toBe('<strong>plain text</strong>');
    expect(text?.querySelector('strong')).toBeNull();
    expect(root.getAttribute('data-size')).toBe('page');
  });

  it('opts a dialog into a bounded text pane and shorter HTML frame', () => {
    const fixture = TestBed.createComponent(MailPreview);
    fixture.componentRef.setInput('html', '<html><body>preview</body></html>');
    fixture.componentRef.setInput('text', 'text');
    fixture.componentRef.setInput('htmlHeading', 'HTML');
    fixture.componentRef.setInput('textHeading', 'Text');
    fixture.componentRef.setInput('size', 'dialog');
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    expect(root.getAttribute('data-size')).toBe('dialog');
    expect(root.querySelector('iframe')?.getAttribute('height')).toBe('512');
    expect(root.querySelector('.plain-text')).not.toBeNull();
  });

  it('fits the frame to the mail through an invisible, script-free probe and removes the probe', () => {
    const fixture = TestBed.createComponent(MailPreview);
    fixture.componentRef.setInput('html', '<html><head></head><body>short mail</body></html>');
    fixture.componentRef.setInput('text', 'text');
    fixture.componentRef.setInput('htmlHeading', 'HTML');
    fixture.componentRef.setInput('textHeading', 'Text');
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    const frame = root.querySelector<HTMLIFrameElement>('[data-testid="email-frame"]');
    const probe = root.querySelector<HTMLIFrameElement>('iframe[aria-hidden="true"]');

    expect(frame?.getAttribute('sandbox')).toBe('');
    expect(probe?.getAttribute('sandbox')).toBe('allow-same-origin');
    expect(probe?.srcdoc).toBe(frame?.srcdoc);

    Object.defineProperty(probe, 'contentDocument', {
      value: { documentElement: { scrollHeight: 300 } },
    });
    probe?.dispatchEvent(new Event('load'));

    expect(frame?.getAttribute('height')).toBe('302');
    expect(root.querySelector('iframe[aria-hidden="true"]')).toBeNull();
  });

  it('measures a new mail again, keeps one probe at a time and removes it on destroy', () => {
    const fixture = TestBed.createComponent(MailPreview);
    fixture.componentRef.setInput('html', '<html><head></head><body>first</body></html>');
    fixture.componentRef.setInput('text', 'text');
    fixture.componentRef.setInput('htmlHeading', 'HTML');
    fixture.componentRef.setInput('textHeading', 'Text');
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    const frame = root.querySelector<HTMLIFrameElement>('[data-testid="email-frame"]');

    fixture.componentRef.setInput('html', '<html><head></head><body>second language</body></html>');
    fixture.detectChanges();

    const probes = root.querySelectorAll<HTMLIFrameElement>('iframe[aria-hidden="true"]');

    expect(probes).toHaveLength(1);
    expect(probes[0]?.srcdoc).toContain('second language');
    expect(probes[0]?.srcdoc).toBe(frame?.srcdoc);

    fixture.destroy();

    expect(document.querySelectorAll('iframe[aria-hidden="true"]')).toHaveLength(0);
    expect(root.querySelector('iframe[aria-hidden="true"]')).toBeNull();
  });
});
