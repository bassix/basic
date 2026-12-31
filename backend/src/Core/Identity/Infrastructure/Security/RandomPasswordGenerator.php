<?php

declare(strict_types=1);

namespace App\Core\Identity\Infrastructure\Security;

use App\Core\Identity\Application\PasswordGenerator;
use App\Core\Identity\Domain\PlainPassword;

/** 24 URL-safe characters from 18 random bytes (144 bits), well inside 8 to 128 characters (R-95-31). */
final readonly class RandomPasswordGenerator implements PasswordGenerator
{
    public function generate(): PlainPassword
    {
        return PlainPassword::fromString(rtrim(strtr(base64_encode(random_bytes(18)), '+/', '-_'), '='));
    }
}
