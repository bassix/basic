<?php

declare(strict_types=1);

namespace App\Core\Identity\Domain;

/** The four fixed, combinable permission profiles (R-32-23a); what each may do is the PermissionCatalog's table. */
enum Profile: string
{
    case Admin = 'ROLE_ADMIN';
    case Editorial = 'ROLE_EDITORIAL';
    case Contact = 'ROLE_CONTACT';
    case Customer = 'ROLE_CUSTOMER';

    /** Unknown names from a client or a stored row are rejected, never ignored (92 "Permissions"). */
    public static function fromName(string $name): self
    {
        return self::tryFrom($name) ?? throw new UnknownProfile(\sprintf('Unknown profile "%s".', $name));
    }
}
