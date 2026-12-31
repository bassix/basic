import {
  type FieldState,
  maxLengthError,
  minLengthError,
  type SchemaPath,
  validate,
} from '@angular/forms/signals';

/** The password rules of the backend (R-95-31): 8 to 128 characters, all characters allowed. */
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;

/**
 * The length rule of a new password, counted in Unicode characters like the backend (`mb_strlen`), not in the UTF-16
 * units of `minLength`/`maxLength`: an emoji is one character. An empty value is left to `required`.
 */
export function passwordLength(path: SchemaPath<string>): void {
  validate(path, ({ value }) => {
    const length = [...value()].length;

    if (length > 0 && length < PASSWORD_MIN) {
      return minLengthError(PASSWORD_MIN);
    }

    return length > PASSWORD_MAX ? maxLengthError(PASSWORD_MAX) : undefined;
  });
}

const KEYS: Readonly<Record<string, string>> = {
  required: 'required',
  minLength: 'tooShort',
  too_short: 'tooShort',
  maxLength: 'tooLong',
  too_long: 'tooLong',
  compromised: 'compromised',
  invalid: 'current',
};

/**
 * The text key of the first error of a password field once it was left or sent: the client rules and the server
 * violations (kind `server`, its code as the message) of R-95-31, and `invalid` of a wrong current password.
 */
export function passwordErrorKey(state: FieldState<string>): string | undefined {
  // A definite refusal clears the credential; its server reason must remain ahead of the resulting required error.
  const error = state.errors().find(error => error.kind === 'server') ?? state.errors()[0];

  if (!state.touched() || error === undefined) {
    return undefined;
  }

  const code = error.kind === 'server' ? (error.message ?? 'required') : error.kind;

  return `auth.password.error.${KEYS[code] ?? 'required'}`;
}
