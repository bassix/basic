import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

import { Icon } from '../icon/icon';

/**
 * A problem detail as the API sends it (RFC 9457, `application/problem+json`). `type` and `instance` are URIs; `title`
 * is the same for every occurrence of the problem, `detail` explains this one. The API sends the texts in the
 * language of the request.
 */
export interface ProblemDetails {
  readonly type?: string;
  readonly title: string;
  readonly status?: number;
  readonly detail?: string;
  readonly instance?: string;
}

/**
 * The error state: what the visitor sees where content could not be loaded. The title and the detail of the problem
 * are the message, the status, type and instance are listed below it as a formatted block, and the `actions` slot takes
 * the way out (retry). It is a live region with `role="alert"`: the error appears after the visitor acted or the page
 * loaded its data, so it is read at once. The heading level is the owner's choice (`level`).
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, TranslocoPipe],
  selector: 'bx-error-state',
  styleUrl: './error-state.scss',
  templateUrl: './error-state.html',
})
export class ErrorState {
  public readonly problem = input.required<ProblemDetails>();
  public readonly level = input<2 | 3 | 4 | 5 | 6>(3);

  /** The fields of the problem that are present, in the order of RFC 9457, with the key of their label. */
  protected readonly facts = computed(() => {
    const { status, type, instance } = this.problem();

    return [
      { key: 'status', value: status === undefined ? undefined : String(status) },
      { key: 'type', value: type },
      { key: 'instance', value: instance },
    ].filter(fact => fact.value !== undefined && fact.value !== '');
  });
}
