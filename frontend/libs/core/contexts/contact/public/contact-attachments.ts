import { InjectionToken } from '@angular/core';

/**
 * What the build-out lets a visitor attach to a contact request (issue 1027). It must match
 * `app.contact.attachments` of the backend (`docs/extension-points.md`): the server enforces the limits again and is
 * the authority; the form only spares the visitor a round trip.
 */
export interface ContactAttachmentSettings {
  /** At most this many files per request. */
  readonly maxFiles: number;
  /** At most this many bytes per file. */
  readonly maxBytes: number;
  /** Allowed file extensions without the dot, lowercase (`pdf`, `xlsx`, `docx`, `dwg`, `dxf`). */
  readonly types: readonly string[];
}

/** The attachment settings of the build-out; `null` (the starter) shows no file control at all. */
export const CONTACT_ATTACHMENTS = new InjectionToken<ContactAttachmentSettings | null>(
  'CONTACT_ATTACHMENTS',
  { providedIn: 'root', factory: () => null },
);

/** The MIME types of the starter's attachment types (the backend allowlist ContactAttachmentTypes, issue 1160). */
const ATTACHMENT_MIME: Readonly<Record<string, string>> = {
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  dwg: 'image/vnd.dwg',
  dxf: 'image/vnd.dxf',
};

/** The `accept` list: each configured extension plus its MIME type. Only a picker hint; the server decides. */
export function attachmentAccept(types: readonly string[]): string {
  return types.flatMap(type => ['.' + type, ATTACHMENT_MIME[type] ?? []].flat()).join(',');
}

export type AttachmentRefusal = 'tooMany' | 'tooLarge' | 'type' | 'empty';

/** Why a file cannot be attached (null: it can). `count` is the number of files already in the list. */
export function refuseAttachment(
  file: { readonly name: string; readonly size: number },
  settings: ContactAttachmentSettings,
  count: number,
): AttachmentRefusal | null {
  const extension = file.name.includes('.') ? (file.name.split('.').pop() ?? '').toLowerCase() : '';

  if (count >= settings.maxFiles) {
    return 'tooMany';
  }

  if (file.size < 1) {
    return 'empty';
  }

  if (file.size > settings.maxBytes) {
    return 'tooLarge';
  }

  return settings.types.includes(extension) ? null : 'type';
}

/** A size for people: whole kilobytes below a megabyte, else megabytes with one decimal. */
export function formatBytes(bytes: number): string {
  return bytes >= 1048576
    ? `${(Math.round((bytes / 1048576) * 10) / 10).toString()} MB`
    : `${Math.max(1, Math.ceil(bytes / 1024)).toString()} KB`;
}
