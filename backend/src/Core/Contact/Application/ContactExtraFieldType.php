<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

/** The kinds of extra contact field a build-out can declare (R-31-12); `Select` and `Radio` accept only declared options. */
enum ContactExtraFieldType: string
{
    case Text = 'text';
    case Textarea = 'textarea';
    case Tel = 'tel';
    case Email = 'email';
    case Select = 'select';
    case Radio = 'radio';

    public function isChoice(): bool
    {
        return self::Select === $this || self::Radio === $this;
    }
}
