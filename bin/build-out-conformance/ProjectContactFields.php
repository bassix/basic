<?php

declare(strict_types=1);

namespace App\Project\Contact;

use App\Core\Contact\Application\ContactExtraField;
use App\Core\Contact\Application\ContactExtraFieldType;
use App\Core\Contact\Application\TypedContactFormExtension;

/**
 * The project request form of the conformance build-out (#1146): six typed fields as a real build-out declares them.
 * The operator mail labels exist in German and English only (the fallback is English); the visitor's form labels are
 * Transloco keys of the project texts in every public language.
 */
final class ProjectContactFields extends TypedContactFormExtension
{
    public function contactFields(): array
    {
        return [
            new ContactExtraField('inquiryType', ContactExtraFieldType::Radio, options: [
                'quote' => ['en' => 'Quote', 'de' => 'Angebot'],
                'info' => ['en' => 'Information', 'de' => 'Information'],
            ], labels: ['en' => 'Request type', 'de' => 'Art der Anfrage']),
            new ContactExtraField('company', labels: ['en' => 'Company', 'de' => 'Unternehmen']),
            new ContactExtraField('location', maxLength: 120, labels: ['en' => 'Location', 'de' => 'Standort']),
            new ContactExtraField('phone', ContactExtraFieldType::Tel, maxLength: 31, labels: ['en' => 'Phone', 'de' => 'Telefon']),
            new ContactExtraField('projectType', ContactExtraFieldType::Select, options: [
                'newBuild' => ['en' => 'New build', 'de' => 'Neubau'],
                'renovation' => ['en' => 'Renovation', 'de' => 'Sanierung'],
                'extension' => ['en' => 'Extension', 'de' => 'Anbau'],
                'interior' => ['en' => 'Interior', 'de' => 'Innenausbau'],
                'other' => ['en' => 'Other', 'de' => 'Sonstiges'],
            ], labels: ['en' => 'Project type', 'de' => 'Projektart']),
            new ContactExtraField('budget', ContactExtraFieldType::Select, options: [
                'b1' => [], 'b2' => [], 'b3' => [], 'b4' => [], 'b5' => [], 'b6' => [],
            ], labels: ['en' => 'Budget', 'de' => 'Budget']),
        ];
    }
}
