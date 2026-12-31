<?php

declare(strict_types=1);

namespace App\Core\Customers\Application\Person;

/**
 * The `version` a customer names when they change something of their own (plan 31, R-31-70, issue 2826): a number over
 * what the customer sees and nothing else. A write of staff that the customer cannot see, a hidden address or a phone
 * number that is not shared, leaves the number as it is, so it neither refuses the customer's next change nor shows in
 * a number that moved. A change the customer can see gives another number, and a write with the number of before is
 * refused. Staff name the revision of the customer; a revision sent here matches nothing.
 *
 * The number says nothing about order: it is equal for equal sights, also when the sight came back to an earlier one.
 * The write itself still runs under the lock of the customer and against the revision it read there.
 */
final class HolderVersion
{
    /**
     * @param array<array-key, mixed> $seen what the customer sees, in a fixed order
     *
     * @return int at least 1 and small enough for a JSON client (52 bits)
     */
    public static function of(array $seen): int
    {
        return 1 + (int) hexdec(substr(hash('sha256', json_encode($seen, \JSON_THROW_ON_ERROR)), 0, 13));
    }
}
