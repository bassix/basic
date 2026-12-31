<?php

declare(strict_types=1);

namespace App\Core\Customers\Application\Person;

use App\Core\Customers\Domain\Person\Source;

/** Who looks at or writes a customer's data: the customer themselves, or staff (plan 31, section 10). */
enum Viewer: string
{
    case Self = 'self';
    case Staff = 'staff';

    public function source(): Source
    {
        return self::Self === $this ? Source::Customer : Source::Staff;
    }
}
