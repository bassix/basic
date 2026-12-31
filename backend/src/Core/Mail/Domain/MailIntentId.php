<?php

declare(strict_types=1);

namespace App\Core\Mail\Domain;

use Symfony\Component\Uid\Uuid;

/**
 * The stable ID of a MailIntent (R-31-01): a UUID v5 over `occasion|recordId|role|lowercase address`, so the same
 * occasion for the same record and recipient always names the same row and the primary key keeps it unique.
 */
final class MailIntentId
{
    /** Every id the outbox gives out: a derived one, or one of GIVEN. */
    public const string PATTERN = '[0-9a-f]{8}-[0-9a-f]{4}-[457][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';

    /** An id that comes from outside, for a mail sent again by hand and for a test mail: random, so never a derived one. */
    private const string GIVEN = '/^[0-9a-f]{8}-[0-9a-f]{4}-[47][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iD';

    private const string UUID_NAMESPACE = 'abc854ac-be14-471b-875a-4eede7e1a18e';

    public static function derive(string $occasion, string $recordId, string $role, string $address): string
    {
        return Uuid::v5(Uuid::fromString(self::UUID_NAMESPACE), implode('|', [$occasion, $recordId, $role, strtolower($address)]))->toRfc4122();
    }

    public static function isGiven(string $id): bool
    {
        return 1 === preg_match(self::GIVEN, $id);
    }
}
