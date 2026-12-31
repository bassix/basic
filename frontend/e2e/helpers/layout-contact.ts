import { expect, request } from '@playwright/test';

import { contactBody, formToken, postContact, ripe, visitor } from './contact';
import { resetLimits, sql } from './native';
import { API, SITE_ORIGIN } from './real-admin';

/** Create a contact and its mail intent through the real public intake, with the normal form token and time gate. */
export async function postLayoutContact(): Promise<void> {
  const visitors = await request.newContext({ extraHTTPHeaders: { Origin: SITE_ORIGIN } });

  try {
    resetLimits();
    const token = await formToken(visitors, API);

    await ripe();
    expect((await postContact(visitors, contactBody(token, visitor('layout')), API)).status()).toBe(
      202,
    );
  } finally {
    await visitors.dispose();
  }
}

/** The id of a contact request: the newest one, or one sent now through the API like a visitor's form does. */
export async function contactRequestId(): Promise<string> {
  const newest = (): unknown =>
    sql('SELECT id FROM contact_request ORDER BY created_at DESC LIMIT 1')[0]?.['id'];

  if (newest() === undefined) {
    await postLayoutContact();
    await expect.poll(newest, { message: 'the request is stored' }).not.toBeUndefined();
  }

  return String(newest());
}

/** A real outbox entry, created by contact intake if the database has no contact mail yet. */
export async function outboxId(): Promise<string> {
  const newest = (): unknown =>
    sql(
      "SELECT id FROM mail_intent WHERE occasion LIKE 'contact-%' ORDER BY created_at DESC, id DESC LIMIT 1",
    )[0]?.['id'];

  if (newest() === undefined) {
    await postLayoutContact();
    await expect.poll(newest, { message: 'the contact mail intent is stored' }).not.toBeUndefined();
  }

  return String(newest());
}
