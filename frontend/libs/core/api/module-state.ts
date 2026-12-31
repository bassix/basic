import { Injectable, signal } from '@angular/core';

/** Fail-closed admin snapshot, independent of the public site's API reader. */
@Injectable({ providedIn: 'root' })
export class ModuleState {
  private readonly session = signal<readonly string[] | null>(null);

  /** AdminSession adopts this together with permissions, before the frame opens. */
  public adopt(modules: readonly string[] | undefined | null): void {
    this.session.set(modules ?? null);
  }

  public active(module: string | undefined): boolean {
    return module === undefined || this.session()?.includes(module) === true;
  }
}
