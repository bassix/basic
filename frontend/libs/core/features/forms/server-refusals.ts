import { signal } from '@angular/core';
import {
  type FieldTree,
  type SchemaPath,
  validateTree,
  type ValidationError,
} from '@angular/forms/signals';

export interface FieldRefusal {
  readonly field: string;
  readonly code: string;
}

/**
 * The field refusals of the server, as errors on their fields. An answer speaks of the form that was sent: once any
 * field differs from it the errors are over, also the one on a field that another field cures. The errors a submit
 * action returns stay until that very field changes, and block every send until then.
 */
export class ServerRefusals {
  private readonly answer = signal<{ sent: string; refused: readonly FieldRefusal[] } | null>(null);

  /** Call in the schema of the form. */
  public rule<T>(path: SchemaPath<T>): void {
    validateTree(path, ({ value, fieldTree }) => {
      const answer = this.answer();
      if (answer?.sent !== JSON.stringify(value())) return undefined;
      const fields = fieldTree as unknown as Record<string, FieldTree<unknown>>;
      return answer.refused.map(
        ({ field, code }): ValidationError.WithOptionalFieldTree => ({
          kind: 'server',
          message: code,
          fieldTree: fields[field],
        }),
      );
    });
  }
  public refuse(sent: unknown, refused: readonly FieldRefusal[]): void {
    this.answer.set({ sent: JSON.stringify(sent), refused });
  }
  /** Before the next send, also of an unchanged form: what the server says then is its new answer. */
  public forget(): void {
    this.answer.set(null);
  }
}
