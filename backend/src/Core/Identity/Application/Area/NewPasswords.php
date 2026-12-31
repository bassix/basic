<?php

declare(strict_types=1);

namespace App\Core\Identity\Application\Area;

use App\Core\Identity\Application\PasswordPolicy;
use App\Core\Identity\Domain\PlainPassword;
use App\Core\Shared\Application\Rejected;

/** Identity's rules for a new password (length and the leak check), published for the customer area. */
final readonly class NewPasswords
{
    public function __construct(private PasswordPolicy $policy)
    {
    }

    /** @throws Rejected 422 `validation` on the named field, 503 `password_check_unavailable` */
    public function __invoke(string $field, #[\SensitiveParameter] mixed $password): PlainPassword
    {
        return ($this->policy)($field, $password);
    }
}
