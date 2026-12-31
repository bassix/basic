<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Security;

use Symfony\Component\HttpFoundation\Request;

/** Old and remembered sessions without an entry use admin for staff, account for customer-only identities. */
final class SessionEntry
{
    public const string KEY = '_account_entry';

    public static function of(Request $request, AccountIdentity $user): string
    {
        $entry = $request->getSession()->get(self::KEY);

        if (\in_array($entry, ['admin', 'account'], true)) {
            return $entry;
        }

        return [] === array_diff($user->getRoles(), ['ROLE_CUSTOMER']) ? 'account' : 'admin';
    }
}
