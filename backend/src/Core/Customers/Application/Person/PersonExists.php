<?php

declare(strict_types=1);

namespace App\Core\Customers\Application\Person;

use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;

/** The unique index refused an address that another person holds, over all customers (R-31-113). */
final class PersonExists extends \RuntimeException
{
    public static function legacy(string $id): Rejected
    {
        return new Rejected(Rejection::CustomerExists, violations: [['field' => PersonInput::ADDRESS, 'code' => 'account']], members: ['customerId' => $id]);
    }

    /**
     * The answer to staff who give a person an address that is taken: 409 `customer_exists`, and the customer whose person holds it.
     *
     * @param ?CustomerId $customer null when the holder is not known
     */
    public static function refusal(?CustomerId $customer, bool $trashed): Rejected
    {
        return new Rejected(
            Rejection::CustomerExists,
            violations: [['field' => PersonInput::ADDRESS, 'code' => $trashed ? 'trash' : 'customer']],
            members: $customer instanceof CustomerId ? ['customerId' => $customer->value] : [],
        );
    }
}
