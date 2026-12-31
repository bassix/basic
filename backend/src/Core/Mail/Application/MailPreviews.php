<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

interface MailPreviews
{
    public const array TEMPLATES = [
        'contact-operator',
        'contact-confirmation',
        'contact-reply',
        'invitation',
        'account-confirm',
        'account-invitation',
        'account-reactivated',
        'staff-access-granted',
        'account-email-change',
        'account-email-changed',
        'account-exists',
        'account-exists-staff',
        'account-closed',
        'contact-assignment',
        'comment-notification',
        'password-reset',
        'password-reset-notice',
        'password-changed',
        'newsletter_confirm',
        'password-reset-requests',
        'mail-account-test',
        'newsletter',
    ];

    /** Mails with a text of their own for one kind of recipient: the name of the preview and the template it shows. */
    public const array VARIANTS = ['password-reset-requests-customer' => 'password-reset-requests'];

    public const array LOCALES = ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'];

    /** @return array{subject: string, html: string, text: string}|null */
    public function render(string $template, string $locale): ?array;
}
