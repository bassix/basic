<?php

declare(strict_types=1);

namespace App\Core\Customers\Application\Person;

/** No such address of this customer, or one the viewer may not know of (R-31-61, R-31-72): one answer, 404. */
final class UnknownAddress extends \RuntimeException
{
}
