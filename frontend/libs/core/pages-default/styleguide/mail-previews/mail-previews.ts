export const MAIL_OCCASIONS = [
  'contact-operator',
  'contact-confirmation',
  'contact-reply',
  'invitation',
  'password-reset',
  'password-reset-notice',
  'password-changed',
  'newsletter_confirm',
  'contact-assignment',
  'comment-notification',
  'password-reset-requests',
  'mail-account-test',
  'newsletter',
] as const;

/**
 * The document of a preview frame: the mail as it is, with links that open nowhere. Every link targets a new window,
 * which the frame's empty sandbox (no `allow-popups`) refuses, so a click leaves neither the frame nor the page.
 */
export { previewDocument } from '../../../components/mail-frame/mail-frame';
