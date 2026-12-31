<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

/**
 * A contact form extension that declares typed extra fields (R-31-12). Extend `TypedContactFormExtension` instead of
 * implementing `ContactFormExtensionInterface` by hand: it derives the OpenAPI schema and the validation from the
 * declaration, and the operator mail labels the values with it.
 */
interface DeclaresContactFields
{
    /** @return list<ContactExtraField> */
    public function contactFields(): array;
}
