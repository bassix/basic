<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

/**
 * What an active customer account may do while the module `customer_account` is on (plan 31, section 14; R-31-13).
 * The account itself holds these actions, no staff profile does.
 */
final class AccountActions
{
    public const string ACCESS = 'account.access';

    public const string UPDATE = 'account.update';

    public const string PASSWORD = 'account.password';

    public const string EMAIL = 'account.email';

    public const string EXPORT = 'account.export';

    public const string CLOSE = 'account.close';

    public const array ALL = [self::ACCESS, self::UPDATE, self::PASSWORD, self::EMAIL, self::EXPORT, self::CLOSE];
}
