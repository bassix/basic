<?php

declare(strict_types=1);

namespace App\Core\Blog\Infrastructure;

use App\Core\Blog\Application\CurrentActor;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;

/** The staff account id of the session (the user identifier is the account id, never an address). */
final readonly class TokenCurrentActor implements CurrentActor
{
    public function __construct(private TokenStorageInterface $tokens)
    {
    }

    public function id(): ?string
    {
        $id = $this->tokens->getToken()?->getUserIdentifier();

        return \is_string($id) && '' !== $id ? $id : null;
    }
}
