<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

/** The leaked-password service did not answer after the retry; the message never names the password or its hash. */
final class LeakedPasswordCheckUnavailable extends \RuntimeException
{
}
