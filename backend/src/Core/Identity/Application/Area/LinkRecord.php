<?php

declare(strict_types=1);

namespace App\Core\Identity\Application\Area;

use Symfony\Component\Uid\Uuid;

/**
 * The mail record of a link that belongs to a record of an area and to one generation of it (plan 31, R-31-36,
 * R-31-96): a registration of the customer area. The mail queue knows a mail by this id alone, so the id itself names
 * both, and the guard of the area can refuse a mail whose generation was replaced while it waited. Base 32 keeps it
 * within the 36 characters of a record id and independent of upper and lower case; it is never the id of an invitation.
 */
final readonly class LinkRecord
{
    private const int MAX_GENERATION = 999_999_999;

    public function __construct(public string $id, public int $generation)
    {
        if (!Uuid::isValid($id) || $generation < 1 || $generation > self::MAX_GENERATION) {
            throw new \InvalidArgumentException('A link record is a UUID with a generation of at most nine digits.');
        }
    }

    public function mailRecordId(): string
    {
        return Uuid::fromString($this->id)->toBase32() . '.' . $this->generation;
    }

    /** Null for every other record id, for example the one of an invitation. */
    public static function fromMailRecordId(string $recordId): ?self
    {
        if (1 !== preg_match('/^([0-7][0-9A-HJKMNP-TV-Z]{25})\.([1-9]\d{0,8})$/D', $recordId, $parts)) {
            return null;
        }

        return new self(Uuid::fromBase32($parts[1])->toRfc4122(), (int) $parts[2]);
    }
}
