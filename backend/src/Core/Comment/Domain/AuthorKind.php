<?php

declare(strict_types=1);

namespace App\Core\Comment\Domain;

/** The public Team badge comes only from this value, never from a visitor's name. */
enum AuthorKind: string
{
    case Guest = 'guest';
    case Customer = 'customer';
    case Team = 'team';
}
