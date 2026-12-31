<?php

declare(strict_types=1);

namespace App\Core\Shared\Domain;

/** Account names and their public attribution snapshots share one length limit. */
final class AccountName
{
    public const int MAX_LENGTH = 100;
}
