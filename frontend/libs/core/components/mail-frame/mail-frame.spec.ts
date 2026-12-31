import { CSP_NONCE, Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { find } from '../../testing/dom';

import { MailFrame } from './mail-frame';
import { nonceStyledPreview, previewDocument } from './mail-frame';

it.each(['light', 'dark'] as const)(
  'forces %s mail CSS without changing content or weakening the nonce',
  scheme => {
    const html =
      '<html><head><style>@media (prefers-color-scheme: dark) {.mail {color: white}}</style></head><body style="margin:0">Mail</body></html>';
    const result = nonceStyledPreview(html, document, 'admin-nonce', scheme);
    expect(result).toContain(scheme === 'dark' ? '@media all' : '@media not all');
    expect(result).toContain('nonce="admin-nonce"');
    expect(result).not.toContain('style="margin:0"');
    expect(nonceStyledPreview(html, document, 'admin-nonce')).toContain(
      '(prefers-color-scheme: dark)',
    );
    const body = '<body>@media (prefers-color-scheme: dark) is part of the message</body>';
    expect(
      nonceStyledPreview(
        html.replace('<body style="margin:0">Mail</body>', body),
        document,
        'admin-nonce',
        scheme,
      ),
    ).toContain(body);
  },
);

@Component({
  imports: [MailFrame],
  template: '<iframe sandbox="" [bxMailFrame]="html()" title="Synthetic preview"></iframe>',
})
class Host {
  public readonly html = signal('<html><head></head><body>First mail</body></html>');
}

it('sets and updates srcdoc synchronously without replacing or opening the sandboxed frame', () => {
  const fixture = TestBed.createComponent(Host);
  fixture.detectChanges();
  const iframe = find<HTMLIFrameElement>(fixture.nativeElement as HTMLElement, 'iframe');
  expect(iframe.getAttribute('srcdoc')).toBe(previewDocument(fixture.componentInstance.html()));
  expect(iframe.getAttribute('sandbox')).toBe('');
  fixture.componentInstance.html.set('<html><head></head><body>Next mail</body></html>');
  fixture.detectChanges();
  expect(find(fixture.nativeElement as HTMLElement, 'iframe')).toBe(iframe);
  expect(iframe.getAttribute('srcdoc')).toBe(previewDocument(fixture.componentInstance.html()));
  expect(iframe.getAttribute('sandbox')).toBe('');
});

it('moves renderer inline styles into nonce-backed CSS while preserving escaped text and email rules', () => {
  const html =
    '<html lang="de"><head><style>.footer { color: teal; }</style></head><body style="margin:0"><p style="white-space:pre-wrap;font-family:Arial,sans-serif">Answer\n\n&gt; &lt;script&gt;customer&lt;/script&gt;</p></body></html>';
  const result = nonceStyledPreview(html, document, 'test-admin-nonce');
  const parsed = new DOMParser().parseFromString(result, 'text/html');
  expect(parsed.querySelectorAll('[style]')).toHaveLength(0);
  expect(parsed.querySelectorAll('style')).toHaveLength(2);
  expect(
    [...parsed.querySelectorAll('style')].every(style => style.nonce === 'test-admin-nonce'),
  ).toBe(true);
  expect(parsed.querySelector('style')?.textContent).toContain('.footer { color: teal; }');
  expect(parsed.querySelectorAll('style')[1]?.textContent).toMatch(/white-space:\s*pre-wrap/);
  expect(parsed.querySelector('p')?.textContent).toBe('Answer\n\n> <script>customer</script>');
  expect(parsed.querySelector('script')).toBeNull();
  expect(parsed.documentElement.lang).toBe('de');
});

it('uses the injected Admin nonce without granting the frame any sandbox capabilities', () => {
  TestBed.configureTestingModule({
    providers: [{ provide: CSP_NONCE, useValue: 'test-admin-nonce' }],
  });
  const fixture = TestBed.createComponent(Host);
  fixture.componentInstance.html.set(
    '<html><head></head><body><p style="color:teal">Preview</p></body></html>',
  );
  fixture.detectChanges();
  const iframe = find<HTMLIFrameElement>(fixture.nativeElement as HTMLElement, 'iframe');
  expect(iframe.getAttribute('sandbox')).toBe('');
  expect(iframe.getAttribute('srcdoc')).toContain('nonce="test-admin-nonce"');
  expect(iframe.getAttribute('srcdoc')).not.toContain('style="color:teal"');
});
