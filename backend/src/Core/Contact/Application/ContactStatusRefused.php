<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

/** A status the inbox does not know (`invalid`) or a change the request's state does not allow (`transition`); carries no input. */
final class ContactStatusRefused extends \RuntimeException
{
    public const string INVALID = 'invalid';

    public const string TRANSITION = 'transition';

    /** @param self::INVALID|self::TRANSITION $reason */
    public function __construct(public readonly string $reason)
    {
        parent::__construct($reason);
    }
}
