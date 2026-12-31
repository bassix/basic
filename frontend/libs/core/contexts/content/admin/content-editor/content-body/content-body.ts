import { ChangeDetectionStrategy, Component, input, output, viewChild } from '@angular/core';
import { type BlockTypeSchema, type PageBlock } from '@basic/api';
import { FormFieldWrapper, Input } from '@basic/components';
import { BlockEditor, type BlockErrors, type PageChoice } from '@basic/contexts/content/blocks';
import { type Locale } from '@basic/i18n';
import { TranslocoPipe } from '@jsverse/transloco';

/** The controlled body shared by a page section and the standalone content detail. */
@Component({
  selector: 'bx-content-body',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BlockEditor, FormFieldWrapper, Input, TranslocoPipe],
  templateUrl: './content-body.html',
  styleUrl: './content-body.scss',
})
export class ContentBody {
  public readonly name = input.required<string>();
  public readonly blocks = input.required<readonly PageBlock[]>();
  public readonly locale = input.required<Locale>();
  public readonly types = input.required<readonly BlockTypeSchema[]>();
  public readonly disabled = input(false);
  public readonly headingLevel = input<2 | 3 | 4>(4);
  public readonly pages = input<readonly PageChoice[]>([]);
  public readonly permissions = input<readonly string[]>([]);
  public readonly userId = input('');
  public readonly error = input('');
  public readonly blockErrors = input<BlockErrors>({});
  public readonly nameChange = output<string>();
  public readonly blocksChange = output<readonly PageBlock[]>();
  private readonly nameField = viewChild(Input);
  public focusName(): void {
    this.nameField()?.focus();
  }
}
