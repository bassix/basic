import { type ReadonlyFieldState } from '@angular/forms/signals';

/** Server codes of a 422 violation (R-31-02) next to the kinds of the client hints. */
const KNOWN = new Set(['required', 'email', 'pattern', 'too_short', 'too_long', 'invalid']);

/** Developer inputs use the existing field-specific messages for the server's generic value violations. */
export function operatorViolationCode(field: string, code: string): string {
  if (code !== 'invalid' && code !== 'too_long') {
    return code;
  }
  if (field === 'developerEmail') {
    return 'email';
  }
  return ['developerCountryCode', 'developerPhone', 'developerUrl'].includes(field)
    ? 'pattern'
    : code;
}

/**
 * The text key of the first error of a field once it was left or a save was tried; a server violation (kind `server`)
 * carries its code as the message.
 */
export function fieldErrorKey(state: ReadonlyFieldState<unknown>): string | undefined {
  const [error] = state.errors();

  if (!state.touched() || error === undefined) {
    return undefined;
  }

  const code = error.kind === 'server' ? (error.message ?? 'invalid') : error.kind;

  if (code === 'maxLength') {
    return error.message === 'email'
      ? 'admin.operator.error.email'
      : 'admin.operator.error.too_long';
  }

  return `admin.operator.error.${KNOWN.has(code) ? code : 'invalid'}`;
}
