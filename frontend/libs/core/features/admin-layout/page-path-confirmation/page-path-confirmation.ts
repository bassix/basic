import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { type EditorPathChange, toApiError } from '@basic/api';
import { Button, Dialog } from '@basic/components';
import { LANGUAGE_NAMES } from '@basic/i18n';
import { TranslocoPipe } from '@jsverse/transloco';

/** Both Structure and the editor confirm the same captured write; cancellation never retries it. */
export async function confirmPagePaths<T>(
  work: (confirmed: boolean) => Promise<T>,
  ask: (paths: readonly EditorPathChange[]) => Promise<boolean>,
  allowLegacy = false,
): Promise<T> {
  try {
    return await work(false);
  } catch (error: unknown) {
    const issue = toApiError(error);
    const paths =
      issue.status === 409 && issue.code === 'paths_change' ? issue.editor?.paths : undefined;
    if (paths === undefined && !(allowLegacy && issue.pageRoute === 'route_confirmation'))
      throw error;
    if (!(await ask(paths ?? []))) throw new DOMException('Page change canceled', 'AbortError');
    return work(true);
  }
}

@Component({
  selector: 'bx-page-path-confirmation',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Button, Dialog, TranslocoPipe],
  templateUrl: './page-path-confirmation.html',
  styleUrl: './page-path-confirmation.scss',
})
export class PagePathConfirmation {
  protected readonly open = signal(false);
  protected readonly paths = signal<readonly EditorPathChange[]>([]);
  protected readonly languages = LANGUAGE_NAMES;
  private answer: ((value: boolean) => void) | null = null;
  private readonly destroy = inject(DestroyRef);

  constructor() {
    this.destroy.onDestroy(() => this.decide(false));
  }

  public confirm(paths: readonly EditorPathChange[]): Promise<boolean> {
    if (this.destroy.destroyed) return Promise.resolve(false);
    this.decide(false);
    this.paths.set(paths);
    this.open.set(true);
    return new Promise<boolean>(resolve => {
      this.answer = resolve;
    });
  }

  protected decide(value: boolean): void {
    const answer = this.answer;
    this.answer = null;
    this.open.set(false);
    answer?.(value);
  }
}
