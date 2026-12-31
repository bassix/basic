<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Infrastructure\ContentSet;

use App\Core\Shared\Application\SetData;

/** Report table sizes to the caller's backup decision without exposing the database. */
final readonly class SetAdmission implements SetData
{
}
