<?php

declare(strict_types=1);

namespace App\Core\Shared\Domain;

/** Rule for a single e-mail address that reaches a mail header: no CR, LF or space (R-95-50), at most 254 characters. */
final readonly class MailAddress
{
    public static function isValid(string $address): bool
    {
        return 1 !== preg_match('/[\r\n\s]/', $address) && \strlen($address) <= 254 && false !== filter_var($address, \FILTER_VALIDATE_EMAIL);
    }

    /** A domain in its ASCII form that can stand in an address: with a dot, and no IP address, which stands there in brackets. */
    public static function isDomain(string $domain): bool
    {
        return !str_starts_with($domain, '[') && self::isValid('a@' . $domain);
    }
}
