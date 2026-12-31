<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

use App\Core\Site\Domain\Operator;

/** The public contact kinds, delivered masked and decoded in the browser (R-95-03), including the public fax (#613). */
enum ContactKind: string
{
    case Email = 'email';
    case Phone = 'phone';
    case Mobile = 'mobile';
    case Whatsapp = 'whatsapp';
    case Fax = 'fax';

    public function valueOf(Operator $operator): ?string
    {
        return match ($this) {
            self::Email    => $operator->publicEmail,
            self::Phone    => $operator->publicPhone,
            self::Mobile   => $operator->mobile,
            self::Whatsapp => $operator->whatsapp,
            self::Fax      => $operator->fax,
        };
    }
}
