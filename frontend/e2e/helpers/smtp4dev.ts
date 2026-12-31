/// <reference types="node" />
import { connect } from 'node:net';

import { expect } from '@playwright/test';

// The mail sink of the e2e job (smtp4dev, docs/ci.md): its REST API lists the received mails and their headers.
// `E2E_MAILER_URL` names the web port; the default is the native stack's smtp4dev (10250).
const MAILER_URL = (process.env['E2E_MAILER_URL'] ?? 'http://127.0.0.1:10250').replace(/\/$/, '');

/**
 * The SMTP and IMAP endpoints of the sink as the application names them, the way bin/lib/dev-native.sh derives them:
 * loopback with the native ports, or the CI job's discovered service address (`DEV_NATIVE_MAILER_HOST`, docs/ci.md).
 */
const SERVICE = process.env['DEV_NATIVE_MAILER_HOST'];
export const SINK = {
  host: SERVICE ?? '127.0.0.1',
  smtpPort: Number(process.env['NATIVE_MAILER_SMTP_PORT'] ?? 10251),
  imapPort: Number(
    SERVICE
      ? (process.env['DEV_NATIVE_MAILER_IMAP_PORT'] ?? 1143)
      : (process.env['NATIVE_MAILER_IMAP_PORT'] ?? 10254),
  ),
};

/**
 * The persona mailboxes (#1668, docs/docker.md): the Admin login reads the built-in `Default` (also the catch-all),
 * Editorial and Contact their own; each has an INBOX and a Sent folder.
 */
export const MAILBOXES = ['Default', 'Editorial', 'Contact'] as const;
export type Mailbox = (typeof MAILBOXES)[number];
export type Folder = 'INBOX' | 'Sent';

export interface Mail {
  id: string;
  subject: string;
  /** Header values by lower-case name, e.g. `from`, `to`, `reply-to`, `message-id`. */
  headers: Record<string, string>;
}

interface Summary {
  id: string;
  subject: string;
}

const details = new Map<string, Mail>();

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${MAILER_URL}/api${path}`, init);

  if (!response.ok)
    throw new Error(`smtp4dev ${init?.method ?? 'GET'} ${path} answered ${response.status}`);

  return (await response.json()) as T;
}

/** A mail with its headers; details are fetched once per mail (smtp4dev ids are unique across mailboxes). */
async function withHeaders(
  { id, subject }: Summary,
  init?: () => RequestInit | undefined,
): Promise<Mail> {
  const known = details.get(id);

  if (known) return known;
  const message = await api<{ headers: { name: string; value: string }[] }>(
    `/messages/${id}`,
    init?.(),
  );
  const mail: Mail = {
    id,
    subject,
    headers: Object.fromEntries(
      message.headers.map(({ name, value }) => [name.toLowerCase(), value]),
    ),
  };

  details.set(id, mail);

  return mail;
}

/** Every mail in the inbox with its headers; details are fetched once per mail. */
export async function inbox(timeout?: () => number): Promise<Mail[]> {
  const options = (): RequestInit | undefined =>
    timeout ? { signal: AbortSignal.timeout(Math.ceil(timeout())) } : undefined;
  const list = await api<{ results: Summary[] }>('/messages?pageSize=500', options());

  return Promise.all(list.results.map(summary => withHeaders(summary, options)));
}

/**
 * Every mail of one persona mailbox folder, page by page. smtp4dev answers an unknown mailbox name with an empty list,
 * so the mailbox must exist first: a missing persona sink fails here instead of reading as "no mail".
 */
export async function capture(mailbox: Mailbox, folder: Folder, pageSize = 50): Promise<Mail[]> {
  const known = (await api<{ name: string }[]>('/mailboxes')).map(({ name }) => name);

  if (!known.includes(mailbox))
    throw new Error(`smtp4dev has no mailbox ${mailbox}: the persona mailboxes are not set up`);
  const mails: Mail[] = [];

  for (let page = 1; ; page++) {
    const list = await api<{ results: Summary[]; pageCount: number }>(
      `/messages?mailboxName=${mailbox}&folderName=${folder}&page=${page}&pageSize=${pageSize}`,
    );

    mails.push(...(await Promise.all(list.results.map(summary => withHeaders(summary)))));
    if (page >= list.pageCount) return mails;
  }
}

/** Where one message is, by its unique Message-ID: the number of copies in each persona mailbox and folder. */
export async function locate(messageId: string): Promise<Record<`${Mailbox}/${Folder}`, number>> {
  const counts = {} as Record<`${Mailbox}/${Folder}`, number>;

  for (const mailbox of MAILBOXES) {
    for (const folder of ['INBOX', 'Sent'] as const) {
      counts[`${mailbox}/${folder}`] = (await capture(mailbox, folder)).filter(
        mail => mail.headers['message-id']?.trim() === messageId,
      ).length;
    }
  }

  return counts;
}

/**
 * Stops or starts the sink's SMTP and IMAP listeners through its settings API; mail stays in memory (#1669, the bounded
 * interruption of the filing journey). The CI service container accepts it, since its persona logins arrive through the
 * same API; a sink that locks its settings (LockSettings, the local Compose and native sinks) fails here visibly. The
 * settings carry the mailbox passwords: they go back unchanged and are never printed.
 */
export async function setSinkRunning(running: boolean): Promise<void> {
  const settings = await api<Record<string, unknown>>('/server');

  if (settings['settingsAreEditable'] !== true)
    throw new Error('The mail sink locks its settings (LockSettings): the test cannot stop it.');
  const response = await fetch(`${MAILER_URL}/api/server`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...settings, isRunning: running }),
  });

  if (!response.ok) throw new Error(`smtp4dev POST /server answered ${response.status}`);
  await expect
    .poll(async () => (await api<{ isRunning: boolean }>('/server')).isRunning, {
      message: `smtp4dev reports running=${running}`,
      timeout: 15_000,
    })
    .toBe(running);
}

/** True once the sink's IMAP listener greets on the endpoint the application uses. */
export function imapGreets(): Promise<boolean> {
  return new Promise(resolve => {
    const socket = connect({ host: SINK.host, port: SINK.imapPort });
    const done = (greets: boolean): void => {
      socket.destroy();
      resolve(greets);
    };

    socket.setTimeout(2_000, () => done(false));
    socket.once('data', data => done(data.toString('latin1').startsWith('* OK')));
    socket.once('error', () => done(false));
  });
}

/** Match complete addresses, including display name forms and multiple recipients. */
export function addresses(mail: Mail, header: 'from' | 'to' | 'cc' | 'reply-to'): string[] {
  return mail.headers[header]?.match(/[\w.!#$%&'*+/=?^_`{|}~-]+@[\w.-]+/g) ?? [];
}

export function namesVisitor(mail: Mail, visitor: string): boolean {
  return (['to', 'cc', 'reply-to'] as const).some(header =>
    addresses(mail, header).some(address => address.toLowerCase() === visitor.toLowerCase()),
  );
}

/** The mails whose Reply-To names the visitor address (the operator notification of a contact request, R-31-04). */
export async function mailsReplyingTo(address: string): Promise<Mail[]> {
  return (await inbox()).filter(mail => (mail.headers['reply-to'] ?? '').includes(address));
}

/** Waits until each address has exactly `count` mails as Reply-To (default one each, 30 s), then returns them. */
export async function waitForReplyTo(
  addresses: string[],
  count = 1,
  timeout = 30_000,
): Promise<Mail[]> {
  await expect
    .poll(
      async () =>
        Promise.all(addresses.map(async address => (await mailsReplyingTo(address)).length)),
      {
        message: `smtp4dev holds ${count} mail(s) for each of ${addresses.join(', ')}`,
        timeout,
        intervals: [500, 1000],
      },
    )
    .toEqual(addresses.map(() => count));

  return (await Promise.all(addresses.map(mailsReplyingTo))).flat();
}

/** Empties the inbox. */
export async function clearInbox(): Promise<void> {
  const response = await fetch(`${MAILER_URL}/api/messages/*`, { method: 'DELETE' });

  if (!response.ok) throw new Error(`smtp4dev DELETE answered ${response.status}`);
  details.clear();
}

/** The mails whose To names the address. */
export async function mailsTo(address: string): Promise<Mail[]> {
  return (await inbox()).filter(mail => (mail.headers['to'] ?? '').includes(address));
}

export const MAIL_DELIVERY_TIMEOUT = 60_000;

/** Waits until the address has received `count` mails (default 60 s), then returns them. */
export async function waitForMailsTo(
  address: string,
  count: number,
  timeout = MAIL_DELIVERY_TIMEOUT,
): Promise<Mail[]> {
  await expect
    .poll(async () => (await mailsTo(address)).length, {
      message: `smtp4dev holds ${count} mail(s) to ${address}`,
      timeout,
      intervals: [500, 1000],
    })
    .toBe(count);

  return mailsTo(address);
}

/** The text or the HTML part of a mail, empty when the mail has no such part. */
export async function mailPart(id: string, part: 'plaintext' | 'html'): Promise<string> {
  const response = await fetch(`${MAILER_URL}/api/messages/${id}/${part}`);

  return response.ok ? response.text() : '';
}
