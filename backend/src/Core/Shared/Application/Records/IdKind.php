<?php

declare(strict_types=1);

namespace App\Core\Shared\Application\Records;

/**
 * Whose id it is: every kind of somebody whom the erasure log, a mail, a comment or a private mail record can name by the id
 * alone. The value is the word for the operator.
 */
enum IdKind: string
{
    case Staff = 'a staff account';
    case Customer = 'a customer';
    case Person = 'a person';
    case CustomerAccount = 'an account of the customer area';

    /** An account of v3 with the Customer profile. It comes along as a person, as staff, as both or not at all. */
    case OldAccount = 'an old customer account';

    /** Stays behind itself, but its mails come along. */
    case Registration = 'a registration';

    /** Whose id the owner of such a record is. */
    public function owner(): ?self
    {
        return match ($this) {
            self::Person                                    => self::Customer,
            self::CustomerAccount, self::OldAccount         => self::Person,
            self::Staff, self::Customer, self::Registration => null,
        };
    }
}
