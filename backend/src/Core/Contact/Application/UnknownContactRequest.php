<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

/** No request has this ID; the caller answers without naming anything about it (R-32-37). */
final class UnknownContactRequest extends \RuntimeException
{
}
