<?php

declare(strict_types=1);

namespace App\Core\Identity\Application\Area;

use App\Core\Identity\Application\MailAdmission;
use App\Core\Identity\Application\StaffMails;
use App\Core\Shared\Application\NotificationRequest;

/**
 * The account mails of an area with its own accounts (plan 31, section 11), published for the customer area:
 * Identity's occasions, branding and mail admission, addressed by what the area knows of the holder.
 */
final readonly class AccountMails
{
    /** Identity's app_user table, including customers who sign in on the website. */
    public const string IDENTITY = \App\Core\Shared\Module\ModuleRegistry::ADMIN;

    /** The owner of a notice is a customer without an account. */
    public const string PERSON = 'person';

    /** The owner of a notice is a registration that has no customer yet. */
    public const string SIGN_UP = 'signup';

    public function __construct(private StaffMails $mails, private MailAdmission $admission, private string $entry)
    {
    }

    /** @param array<string, string> $fields */
    public function to(string $accountId, string $address, ?string $name, string $locale, string $occasion, string $recordId, array $fields = []): NotificationRequest
    {
        return $this->mails->toHolder($accountId, $address, $name, $locale, $occasion, $recordId, $fields);
    }

    /**
     * The same notice for every system recipient of the operator; production records a failure when nobody is named.
     *
     * @param array<string, string> $fields
     *
     * @return list<NotificationRequest>
     */
    public function toSystem(string $occasion, string $recordId, array $fields = []): array
    {
        return $this->mails->toSystem($occasion, $recordId, $fields);
    }

    /**
     * What became of the mails of this kind with these record ids: `queued`, `sending`, `accepted`, `unknown`, `failed` or
     * `cancelled`.
     *
     * @param list<string> $recordIds
     *
     * @return array<string, string> by record; one without a mail is left out
     */
    public function deliveriesOf(string $occasion, array $recordIds): array
    {
        return $this->admission->deliveriesOf($occasion, $recordIds);
    }

    /** When the last mail of this kind was queued for the account that went out or is on its way; null when there was none. */
    public function lastOf(string $occasion, string $accountId): ?\DateTimeImmutable
    {
        return $this->admission->lastOf($occasion, $accountId);
    }

    /** Date and time as the account mails print them, in the time zone of the site. */
    public function date(\DateTimeImmutable $at): string
    {
        return $this->mails->accountDate($at);
    }

    /** The same in the language of the mail, as the confirmation of a registration prints it. */
    public function dateIn(\DateTimeImmutable $at, string $locale): string
    {
        return $this->mails->date($at, $locale);
    }

    /**
     * One transaction for a change and its mail, under the admission fence of the mail queue.
     *
     * @template T
     *
     * @param \Closure(): T $work
     *
     * @return T
     */
    public function within(\Closure $work): mixed
    {
        return $this->admission->within($work);
    }

    /** Whether the queue has room for all of these mails. Inside `within`. */
    public function fits(NotificationRequest ...$mails): bool
    {
        return $this->admission->fits(array_values($mails));
    }

    /**
     * Queues the mail. Inside `within`, after `fits`.
     *
     * @param ?string $privateOwnerId the account a neutral notice belongs to: the mail itself does not name it, so the
     *                                erasure of that account finds the notice through a private record of this area
     * @param ?string $ownerKind      one of the constants above, when the owner is not an account of the area
     */
    public function dispatch(NotificationRequest $mail, ?string $privateOwnerId = null, ?string $ownerKind = null): void
    {
        $this->admission->dispatch([$mail], $privateOwnerId, $ownerKind ?? $this->entry);
    }
}
