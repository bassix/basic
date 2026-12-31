<?php

declare(strict_types=1);

namespace App\Core\Blog\Application\Upgrade;

/** No usable backup; the message names what is missing and never a secret. */
final class BackupRefused extends \RuntimeException
{
}
