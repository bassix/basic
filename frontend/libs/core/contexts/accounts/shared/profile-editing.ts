import { computed, Injectable, signal } from '@angular/core';

/** The account header and the profile share a single leave decision. */
@Injectable({ providedIn: 'root' })
export class ProfileEditing {
  private readonly owner = signal<{
    blocked: () => boolean;
    leave: () => boolean | Promise<boolean>;
  } | null>(null);
  public readonly blocked = computed(() => this.owner()?.blocked() ?? false);

  public register(blocked: () => boolean, leave: () => boolean | Promise<boolean>): () => void {
    const owner = { blocked, leave };
    this.owner.set(owner);
    return () => {
      if (this.owner() === owner) this.owner.set(null);
    };
  }

  public canLeave(): boolean | Promise<boolean> {
    return this.owner()?.leave() ?? true;
  }
}
