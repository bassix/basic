<?php

declare(strict_types=1);

namespace App\Core\Shared\Application\Records;

/** The database was asked to commit and did not confirm it. The records are all in, or none is; the message says how to find out. */
final class ImportUnconfirmed extends \RuntimeException
{
}
