<?php

declare(strict_types=1);

namespace App\Core\Identity\Infrastructure\Security;

use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Domain\PlainPassword;
use Symfony\Component\PasswordHasher\Hasher\PasswordHasherFactoryInterface;
use Symfony\Component\PasswordHasher\PasswordHasherInterface;

/** The named hasher `identity` of security.yaml (Argon2id); the login's security user will point at the same name. */
final readonly class SymfonyPasswordHasher implements PasswordHasher
{
    public const string NAME = 'identity';

    /** Argon2id of a discarded random password with the cost of the `identity` hasher (m=64 MiB, t=4, p=1); a test keeps them equal. */
    public const string NO_ACCOUNT_HASH = '$argon2id$v=19$m=65536,t=4,p=1$rMmvGmim8RqapSZ3GG938Q$uacY88ci8v5jueMeUKvupfZ51F786uLMqXJrkbxwCJs';

    private PasswordHasherInterface $hasher;

    public function __construct(PasswordHasherFactoryInterface $factory)
    {
        $this->hasher = $factory->getPasswordHasher(self::NAME);
    }

    public function hash(PlainPassword $password): string
    {
        return $this->hasher->hash($password->reveal());
    }

    public function verify(?string $hash, PlainPassword $password): bool
    {
        return $this->hasher->verify($hash ?? self::NO_ACCOUNT_HASH, $password->reveal()) && null !== $hash;
    }
}
