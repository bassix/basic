<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Domain\PlainPassword;

/** Records every hash it is asked to verify against and counts the hashings; `hash-of:<password>` stands for a real hash. */
final class SpyPasswordHasher implements PasswordHasher
{
    /** @var list<?string> */
    public array $verified = [];

    public int $hashed = 0;

    /** @var (\Closure(): void)|null */
    public ?\Closure $onHash = null;

    public function hash(PlainPassword $password): string
    {
        ++$this->hashed;

        if ($this->onHash instanceof \Closure) {
            ($this->onHash)();
        }

        return $this->hashOf($password);
    }

    public function verify(?string $hash, PlainPassword $password): bool
    {
        $this->verified[] = $hash;

        return null !== $hash && $hash === $this->hashOf($password);
    }

    private function hashOf(PlainPassword $password): string
    {
        return 'hash-of:' . $password->reveal();
    }
}
