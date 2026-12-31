<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

/** No customer with this id outside the trash: 404 for staff. */
final class UnknownHolder extends \RuntimeException
{
}
