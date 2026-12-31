<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

use App\Core\Identity\Application\Area\AccountMails;

/**
 * The ordered decision table of a registration request (plan 31, 8.1, R-31-53): the first row that holds decides which
 * record goes on and which mail goes out. It is evaluated under the address lock. The answer to the visitor is the
 * same for every row and is not decided here (R-31-54).
 *
 * | Row | State of the address                                          | Record        | Mail                 |
 * |-----|---------------------------------------------------------------|---------------|----------------------|
 * | D1  | customer in the trash                                         | none          | `account-closed`     |
 * | D2  | account deactivated                                           | none          | `account-closed`     |
 * | D3  | account active                                                | none          | `account-exists`     |
 * | D3i | private account invited                                       | none          | `account-invitation` |
 * | D3o | a company guest or company invitation                         | none          | `account-closed`     |
 * | D4  | a pending registration inside its days                        | this one      | `account-confirm`    |
 * | D5  | a registration staff moved to the trash                       | none          | `account-closed`     |
 * | D6  | one ended by the clock, or pending beyond its days; the newest| this one again| `account-confirm`    |
 * | D7  | none of these: unknown, a guest, an address only staff use    | a new one     | `account-confirm`    |
 *
 * Staff may have mistyped the address of a company contact. Registration cannot create or renew access to a company.
 */
final readonly class RegistrationDecision
{
    public const string CONFIRM = 'account-confirm';

    public const string EXISTS = 'account-exists';

    public const string INVITE = 'account-invitation';

    public const string CLOSED = 'account-closed';

    /**
     * @param self::CONFIRM|self::EXISTS|self::INVITE|self::CLOSED $mail
     * @param ?Registration                                        $continues the registration that goes on; null with CONFIRM means a new one
     * @param ?string                                              $ownerId   whose record a neutral notice belongs to; the account that is invited again
     * @param ?string                                              $ownerKind the kind of that owner, null for an account
     */
    private function __construct(public string $row, public string $mail, public ?Registration $continues = null, public ?string $ownerId = null, public ?string $ownerKind = null)
    {
    }

    /**
     * @param array{id: string, status: string}|null $legacy        Identity customer before the switch
     * @param list<Registration>                     $registrations every registration of the address, the newest first
     */
    public static function of(?AddressStanding $standing, array $registrations, \DateTimeImmutable $now, ?array $legacy = null): self
    {
        if (null !== $legacy) {
            // The erasure record uses the Identity owner table, even for a website sign-in.
            return match ($legacy['status']) {
                'active' => new self('D3', self::EXISTS, ownerId: $legacy['id'], ownerKind: AccountMails::IDENTITY),
                'trash'  => new self('D1', self::CLOSED, ownerId: $legacy['id'], ownerKind: AccountMails::IDENTITY),
                default  => new self('D2', self::CLOSED, ownerId: $legacy['id'], ownerKind: AccountMails::IDENTITY),
            };
        }

        if ($standing instanceof AddressStanding) {
            $owner = $standing->accountId ?? $standing->personId->value;
            $kind = null === $standing->accountId ? AccountMails::PERSON : null;

            if ($standing->trashed) {
                return new self('D1', self::CLOSED, ownerId: $owner, ownerKind: $kind);
            }

            if ('deactivated' === $standing->account) {
                return new self('D2', self::CLOSED, ownerId: $owner, ownerKind: $kind);
            }

            if ('invited' === $standing->account) {
                return $standing->admitsRegistration() ? new self('D3i', self::INVITE, ownerId: $owner) : new self('D3o', self::CLOSED, ownerId: $owner);
            }

            if (null !== $standing->account) {
                return new self('D3', self::EXISTS, ownerId: $owner, ownerKind: $kind);
            }

            if (!$standing->admitsRegistration()) {
                return new self('D3o', self::CLOSED, ownerId: $owner, ownerKind: $kind);
            }
        }
        $waiting = array_find($registrations, static fn (Registration $one): bool => $one->isWaiting($now));

        if ($waiting instanceof Registration) {
            return new self('D4', self::CONFIRM, $waiting);
        }
        $trashed = array_find($registrations, static fn (Registration $one): bool => RegistrationStatus::Trash === $one->status);

        if ($trashed instanceof Registration) {
            return new self('D5', self::CLOSED, ownerId: $trashed->id, ownerKind: AccountMails::SIGN_UP);
        }
        // A pending one beyond its days comes first: it still holds the address (`pending_email`).
        $ended = array_find($registrations, static fn (Registration $one): bool => RegistrationStatus::Pending === $one->status) ?? $registrations[0] ?? null;

        return $ended instanceof Registration ? new self('D6', self::CONFIRM, $ended) : new self('D7', self::CONFIRM);
    }
}
