import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { Alert, BusyFields, Button, Dialog, FormFieldWrapper, Input } from '@basic/components';
import { TranslocoPipe } from '@jsverse/transloco';

import { PasswordConfirmation } from '../password-confirmation';

/** The same remembered-session prompt is rendered by either protected frame. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    BusyFields,
    NgTemplateOutlet,
    Alert,
    Button,
    Dialog,
    FormFieldWrapper,
    Input,
    TranslocoPipe,
  ],
  selector: 'bx-password-confirmation-dialog',
  templateUrl: './password-confirmation-dialog.html',
  styleUrl: './password-confirmation-dialog.scss',
})
export class PasswordConfirmationDialog {
  public readonly label = input<string>();
  public readonly embedded = input(false);
  protected readonly confirmation = inject(PasswordConfirmation);
}
