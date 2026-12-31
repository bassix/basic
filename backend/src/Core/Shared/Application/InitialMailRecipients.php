<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/** Explicit destinations for the first production seed only. Never fall back to them at delivery time. */
final readonly class InitialMailRecipients
{
    /** @var list<string> */
    public array $contactRecipients;

    /** @var list<string> */
    public array $systemRecipients;

    public function __construct(?string $contact = null, ?string $system = null)
    {
        $this->contactRecipients = null === $contact || '' === $contact ? [] : [$contact];
        $this->systemRecipients = null === $system || '' === $system ? [] : [$system];
    }

    public function inspect(MailAddressCheck $check): void
    {
        $check->recipients('MAIL_INITIAL_CONTACT_RECIPIENT', $this->contactRecipients);
        $check->recipients('MAIL_INITIAL_SYSTEM_RECIPIENT', $this->systemRecipients);
    }
}
