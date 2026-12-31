<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

use App\Core\Shared\Application\AntiSpam\Submission;

/** Base of a build-out extension that only declares typed fields: schema and validation follow from `contactFields()`. */
abstract class TypedContactFormExtension implements ContactFormExtensionInterface, DeclaresContactFields
{
    final public function fields(): array
    {
        $schemas = [];

        foreach ($this->contactFields() as $field) {
            $schemas[$field->name] = $field->schema();
        }

        return $schemas;
    }

    final public function violations(Submission $submission): array
    {
        $violations = [];

        foreach ($this->contactFields() as $field) {
            $code = $field->violation($submission->extra[$field->name] ?? null);

            if (null !== $code) {
                $violations[] = ['field' => 'extra.' . $field->name, 'code' => $code];
            }
        }

        return $violations;
    }
}
