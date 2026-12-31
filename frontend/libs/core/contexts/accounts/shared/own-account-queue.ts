import { Injectable } from '@angular/core';

/**
 * Everything that saves the own account or reads it anew, one after the other (issue 3014): the language of the header,
 * the profile and a reload. Each begins when the one before has ended and taken over its answer, so it knows the
 * version of that moment, and an older reading never replaces a newer account.
 */
@Injectable({ providedIn: 'root' })
export class OwnAccountQueue {
  private last: Promise<void> | null = null;

  /** Starts at once when nothing is running. A failure is the caller's; the next one runs all the same. */
  public run<T>(work: () => Promise<T>): Promise<T> {
    const turn = this.last === null ? work() : this.last.then(work);
    const ended = turn.then(
      () => undefined,
      () => undefined,
    );
    this.last = ended;
    void ended.then(() => {
      if (this.last === ended) this.last = null;
    });
    return turn;
  }
}
