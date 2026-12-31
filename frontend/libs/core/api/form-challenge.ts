import { InjectionToken } from '@angular/core';

import { type FormToken } from './form-token';

/** A build-out collects a fresh proof for each POST; no proof is stored in SSR or transfer state. */
export interface FormChallenge {
  solve(form: 'contact' | 'comment', token: FormToken): Promise<string | undefined>;
}

/** Pair a build-out provider with its backend ChallengeVerifier. The starter needs no proof. */
export const FORM_CHALLENGE = new InjectionToken<FormChallenge>('FORM_CHALLENGE', {
  providedIn: 'root',
  factory: () => ({ solve: () => Promise.resolve(undefined) }),
});
