<?php

declare(strict_types=1);

namespace App\Core\Shared\Application\Records;

/**
 * Removes what the import wrote about erased persons (#2600). Runs inside the transaction of the import, in the order of the
 * declarations, so an erased person is never visible, not even for a moment.
 */
interface ForgetsPersons
{
    public function forgetPersons(ErasedPersons $persons): void;
}
