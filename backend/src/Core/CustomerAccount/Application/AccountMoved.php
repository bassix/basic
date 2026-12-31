<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

/** A compare and set on an account or its customer lost in spite of the locks. Thrown inside the transaction, which is gone then. */
final class AccountMoved extends \RuntimeException
{
}
