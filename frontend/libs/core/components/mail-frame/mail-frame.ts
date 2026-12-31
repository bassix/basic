import { DOCUMENT } from '@angular/common';
import {
  CSP_NONCE,
  ChangeDetectionStrategy,
  Component,
  Directive,
  ElementRef,
  type OnChanges,
  inject,
  input,
} from '@angular/core';

/** Add a target to links inside a frame whose empty sandbox blocks popups and page navigation. */
export function previewDocument(html: string): string {
  return html.replace('<head>', '<head>\n<base target="_blank">');
}

/**
 * A srcdoc frame inherits the Admin CSP. Email inline styles therefore need the same nonce-backed
 * stylesheet mechanism as Angular's styles; relaxing the parent policy would affect the whole Admin.
 * This transformation is for HTML from the authenticated, escaping mail renderer only.
 */
export function nonceStyledPreview(
  html: string,
  document: Document,
  nonce: string | null,
  scheme?: 'light' | 'dark',
): string {
  const condition = scheme === 'dark' ? '@media all' : '@media not all';
  if (scheme)
    html = html.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, css =>
      css.replace(/@media\s*\(prefers-color-scheme:\s*dark\)/i, condition),
    );
  const Parser = document.defaultView?.DOMParser;
  if (!nonce || !Parser || !/^[A-Za-z0-9+/_=-]+$/.test(nonce)) return previewDocument(html);

  // The fixed Twig renderer uses quoted style attributes. Make them inert before parsing: the
  // browser otherwise enforces the inherited CSP even in DOMParser and empties CSSStyleDeclaration.
  const inert = html
    .replace(/\sstyle=(['"])/gi, ' data-bx-mail-inline=$1')
    .replace(/<style(?=[\s>])/gi, `<style nonce="${nonce}"`);
  const mail = new Parser().parseFromString(inert, 'text/html');
  const rules: string[] = [];
  mail.querySelectorAll<HTMLElement>('[data-bx-mail-inline]').forEach((element, index) => {
    const value = (element.getAttribute('data-bx-mail-inline') ?? '').replaceAll('<', '\\3c ');
    element.removeAttribute('data-bx-mail-inline');
    element.setAttribute('data-bx-mail-style', String(index));
    rules.push(`html [data-bx-mail-style="${index}"] { ${value} }`);
  });
  const styles = mail.createElement('style');
  styles.setAttribute('nonce', nonce);
  styles.textContent = rules.join('\n');
  mail.head.append(styles);
  mail.querySelectorAll('style').forEach(style => style.setAttribute('nonce', nonce));
  return previewDocument(`<!doctype html>\n${mail.documentElement.outerHTML}`);
}

/**
 * Sets the mail into its frame through the DOM: no Angular binding of `srcdoc`, so no sanitizer bypass is needed. The
 * frame carries an empty `sandbox`: no script, no form, no popup, no navigation of the page.
 */
@Directive({ selector: 'iframe[bxMailFrame]' })
export class MailFrame implements OnChanges {
  public readonly bxMailFrame = input.required<string>();
  public readonly scheme = input<'light' | 'dark'>();

  private readonly frame = inject<ElementRef<HTMLIFrameElement>>(ElementRef).nativeElement;
  private readonly document = inject(DOCUMENT);
  private readonly nonce = inject(CSP_NONCE, { optional: true });

  public ngOnChanges(): void {
    // Populate the frame in the same change-detection pass, before any asynchronous frame probes.
    this.frame.setAttribute(
      'srcdoc',
      nonceStyledPreview(this.bxMailFrame(), this.document, this.nonce, this.scheme()),
    );
  }
}

/** A fully sandboxed, responsive mail preview with no script, form, popup or page navigation. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MailFrame],
  selector: 'bx-mail-preview-frame',
  styleUrl: './mail-frame.scss',
  template: '<iframe sandbox="" [bxMailFrame]="html()" [title]="title()"></iframe>',
})
export class MailPreviewFrame {
  public readonly html = input.required<string>();
  public readonly title = input.required<string>();
}
