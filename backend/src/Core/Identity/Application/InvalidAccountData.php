<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

/** A domain rule refused the input (address shape, password length, profile name); the message is safe to show. */
final class InvalidAccountData extends \InvalidArgumentException
{
    public static function from(\InvalidArgumentException $rule): self
    {
        return new self($rule->getMessage(), 0, $rule);
    }
}
