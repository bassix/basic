<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

final class EmailAlreadyInUse extends \RuntimeException
{
    public function __construct(?\Throwable $previous = null, public readonly ?string $accountId = null, public readonly string $kind = 'account')
    {
        parent::__construct('An account with this e-mail address already exists.', 0, $previous);
    }
}
