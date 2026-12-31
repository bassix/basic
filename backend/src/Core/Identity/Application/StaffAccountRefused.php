<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

/** The ensure step stops instead of touching an account it must not change; the message is safe to show. */
final class StaffAccountRefused extends \RuntimeException
{
}
