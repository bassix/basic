import {
  ChangeDetectionStrategy,
  Component,
  effect,
  input,
  model,
  output,
  signal,
} from '@angular/core';
import { disabled, FormField, form } from '@angular/forms/signals';
import { Alert, Button, Dialog, FormFieldWrapper, Input, Tab, Tabs } from '@basic/components';
import { editorLanguage, LANGUAGE_NAMES, type Locale, SUPPORTED_LOCALES } from '@basic/i18n';
import { TranslocoPipe } from '@jsverse/transloco';

export type RootLabelsModel = Record<Locale, string>;

export function rootLabelsModel(labels: Readonly<Partial<RootLabelsModel>> = {}): RootLabelsModel {
  return Object.fromEntries(
    SUPPORTED_LOCALES.map(locale => [locale, labels[locale] ?? '']),
  ) as RootLabelsModel;
}

/** Shared display-label form only; consumer loaders, revisions and deletion policies stay in their workspaces. */
@Component({
  selector: 'bx-root-label-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Alert, Button, Dialog, FormField, FormFieldWrapper, Input, Tab, Tabs, TranslocoPipe],
  templateUrl: './root-label-dialog.html',
  styleUrl: './root-label-dialog.scss',
})
export class RootLabelDialog {
  public readonly open = input.required<boolean>();
  public readonly heading = input.required<string>();
  public readonly busy = input(false);
  public readonly conflict = input(false);
  public readonly error = input('');
  public readonly labels = model.required<RootLabelsModel>();
  public readonly save = output<Event>();
  public readonly dismissed = output<void>();
  public readonly reload = output<void>();
  protected readonly selected = signal(0);
  protected readonly languages = SUPPORTED_LOCALES.map(locale => ({
    locale,
    name: LANGUAGE_NAMES[locale],
  }));
  protected readonly fields = form(this.labels, path => disabled(path, () => this.busy()));

  constructor() {
    effect(() => {
      if (this.open()) this.selected.set(editorLanguage());
    });
  }
  protected submit(event: Event): void {
    event.preventDefault();
    this.save.emit(event);
  }
}
