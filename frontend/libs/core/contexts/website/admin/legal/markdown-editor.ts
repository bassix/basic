import { ChangeDetectionStrategy, Component, input, model, output, viewChild } from '@angular/core';
import { type FormValueControl } from '@angular/forms/signals';
import { Textarea } from '@basic/components';
import { TranslocoPipe } from '@jsverse/transloco';

/**
 * Shared Markdown source control of legal documents and posts; HTML rendering belongs to the safe preview. A hint
 * names the two link forms of the content: a site path and a link with the title `button`.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Textarea, TranslocoPipe],
  selector: 'bx-markdown-editor',
  styles:
    '@reference "#basic.css"; :host { .hint { @apply text-body-2 text-on-surface-variant; } }',
  template: `<bx-textarea [rows]="rows()" [(value)]="value" [disabled]="disabled()" [readonly]="readonly()"
    [invalid]="invalid()" [required]="required()" (touch)="touch.emit()" />
    <p class="hint">{{ hint() ?? ('admin.markdownHint' | transloco) }}</p>`,
})
export class MarkdownEditor implements FormValueControl<string> {
  public readonly hint = input<string>();
  public readonly rows = input(16);
  public readonly value = model('');
  public readonly disabled = input(false);
  public readonly readonly = input(false);
  public readonly invalid = input(false);
  public readonly required = input(false);
  public readonly touch = output<void>();
  private readonly field = viewChild.required(Textarea);
  public focus(options?: FocusOptions): void {
    this.field().focus(options);
  }
}
