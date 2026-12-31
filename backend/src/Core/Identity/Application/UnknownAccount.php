<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

/** The account id of an admin request names no account; the caller answers 404 without anything about it. */
final class UnknownAccount extends \RuntimeException
{
}
