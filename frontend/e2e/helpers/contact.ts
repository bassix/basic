/// <reference types="node" />
import { request as httpRequest } from 'node:http';

import { type APIRequestContext, type APIResponse, expect } from '@playwright/test';

import { FIRST_LOCALE } from './site-languages';

// Contact submissions without the browser (R-31-02): the form token of `GET /api/forms/token?form=contact` and the JSON
// body of `POST /api/contact`. The minimum time of 3 s runs from `ts0`, so `ripe` waits it out once for a whole batch.
export interface FormToken {
  ts0: number;
  ts: number;
  nonce: string;
  sig: string;
}

/** A run-unique visitor address (the e-mail limit is 3 per hour, R-95-12); `.example.org` is reserved. */
export const visitor = (label: string): string =>
  `e2e-${label}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}@example.org`;

export async function formToken(request: APIRequestContext, base = ''): Promise<FormToken> {
  const response = await request.get(`${base}/api/forms/token?form=contact`);

  expect(response.status()).toBe(200);

  return (await response.json()) as FormToken;
}

/** Waits until the token is older than the minimum time of 3 s (R-95-11). */
export const ripe = async (): Promise<void> => new Promise(resolve => setTimeout(resolve, 3_200));

export function contactBody(
  token: FormToken,
  email: string,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    ...token,
    name: 'Playwright Visitor',
    email,
    subject: 'Question from the mail e2e suite',
    // the address in the text keeps the content unique: the same client and content within 60 s is dropped (R-95-11)
    message: `I would like to know more about your offer. Sent by the mail e2e suite as ${email}.`,
    consent: true,
    locale: FIRST_LOCALE,
    hp: '',
    ...extra,
  };
}

export async function postContact(
  request: APIRequestContext,
  body: Record<string, unknown>,
  base = '',
): Promise<APIResponse> {
  return request.post(`${base}/api/contact`, { data: body });
}

/**
 * `POST /api/contact` straight to the backend from a chosen loopback source address, so that the backend sees a client
 * of its own (127.0.0.2 and up exist on Linux only). Resolves with the status code.
 */
export async function postFrom(
  localAddress: string,
  api: string,
  body: Record<string, unknown>,
): Promise<number> {
  const payload = JSON.stringify(body);

  return new Promise((resolve, reject) => {
    const outgoing = httpRequest(
      `${api}/api/contact`,
      {
        method: 'POST',
        localAddress,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
        },
      },
      response => {
        response.resume();
        response.on('end', () => resolve(response.statusCode ?? 0));
      },
    );

    outgoing.on('error', reject);
    outgoing.end(payload);
  });
}
