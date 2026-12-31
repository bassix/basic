<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Contact\Application\ContactExtraField;
use App\Core\Contact\Application\ContactExtraFieldType;
use App\Core\Contact\Application\TypedContactFormExtension;

/** The project-request form of a build-out in the test kernel: one field of each type, labels in English and German (R-31-12). */
final class ProjectRequestFields extends TypedContactFormExtension
{
    /** A test switches the fields on and, in tearDown, off again: the other tests run without a build-out extension. */
    public static bool $enabled = false;

    public function contactFields(): array
    {
        return !self::$enabled ? [] : [
            new ContactExtraField('company', labels: ['en' => 'Company', 'de' => 'Firma']),
            new ContactExtraField('phone', ContactExtraFieldType::Tel, labels: ['en' => 'Phone', 'de' => 'Telefon']),
            new ContactExtraField('contactMail', ContactExtraFieldType::Email, labels: ['en' => 'Second e-mail']),
            new ContactExtraField('product', ContactExtraFieldType::Select, options: ['facades' => ['en' => 'Facades', 'de' => 'Fassaden'], 'roofs' => []], labels: ['en' => 'Product group', 'de' => 'Produktgruppe']),
            new ContactExtraField('type', ContactExtraFieldType::Radio, options: ['technical' => ['en' => 'Technical enquiry'], 'quote' => []], labels: ['en' => 'Request type']),
            new ContactExtraField('details', ContactExtraFieldType::Textarea, labels: ['en' => 'Project details', 'de' => 'Projektdetails']),
        ];
    }
}
