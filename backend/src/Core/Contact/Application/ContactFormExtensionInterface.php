<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

use App\Core\Shared\Application\AntiSpam\Submission;

/**
 * Extension point of the contact form (R-31-04): a build-out service implementing this interface is tagged
 * `app.contact_form_extension` by `config/services.yaml`. It declares additional fields of `extra` with their OpenAPI schema and validates them; the declared
 * values are stored in `ContactRequest.extra`, undeclared keys of `extra` are dropped. An extension never reaches
 * recipients, headers or the sender (R-95-50): they exist only in the mail use case, which reads the operator's routing.
 */
interface ContactFormExtensionInterface
{
    /** @return array<string, array<string, mixed>> field name to OpenAPI schema, e.g. `['company' => ['type' => 'string', 'maxLength' => 100]]` */
    public function fields(): array;

    /** @return list<array<string, string>> violations with `field` (`extra.<name>`) and `code`, never a value */
    public function violations(Submission $submission): array;
}
