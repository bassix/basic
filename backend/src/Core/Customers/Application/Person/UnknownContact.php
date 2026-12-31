<?php

declare(strict_types=1);

namespace App\Core\Customers\Application\Person;

/** No such contact detail of this customer, or one the viewer does not see. */
final class UnknownContact extends \RuntimeException
{
}
