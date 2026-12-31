<?php

declare(strict_types=1);

namespace App\Core\Contact\Presentation\Web;

use App\Core\Contact\Application\ContactExtraField;

/** What the pages of the no-JS form need to know besides the request: read once, before anything else can fail. */
final readonly class ContactFormSite
{
    /**
     * @param list<string>                     $locales
     * @param array<string, ContactExtraField> $extraFields
     */
    public function __construct(public string $name, public string $defaultLocale, public array $locales, public array $extraFields)
    {
    }
}
