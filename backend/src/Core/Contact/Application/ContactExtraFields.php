<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

use App\Core\Contact\Domain\ContactRequest;
use Symfony\Component\DependencyInjection\Attribute\AutowireIterator;

/**
 * The extra fields of the registered extensions as the mail and the no-JS form see them (R-31-12). `mailFields` turns the
 * stored values into plaintext entries `extra:<name>` (value) and `extra-label:<name>` (label) for the operator
 * notification: only strings, shortened, the label of the request's locale, a choice by its option label. Nothing here
 * reaches a header or a recipient (R-95-50); the template escapes (R-95-53).
 */
final readonly class ContactExtraFields
{
    public const string VALUE = 'extra:';
    public const string LABEL = 'extra-label:';
    private const int MAIL_MAX = 2000;

    /** @param iterable<ContactFormExtensionInterface> $extensions */
    public function __construct(#[AutowireIterator('app.contact_form_extension')] private iterable $extensions)
    {
    }

    /** @return array<string, ContactExtraField> */
    public function declared(): array
    {
        $declared = [];

        foreach ($this->extensions as $extension) {
            foreach ($extension instanceof DeclaresContactFields ? $extension->contactFields() : [] as $field) {
                $declared += [$field->name => $field];
            }
        }

        return $declared;
    }

    /** @return array<string, string> */
    public function mailFields(ContactRequest $request): array
    {
        $declared = $this->declared();
        $fields = [];

        foreach ($request->extra() as $name => $value) {
            if (!\is_string($value) || '' === trim($value)) {
                continue;
            }
            $field = $declared[$name] ?? null;
            $text = trim($value);
            $fields[self::VALUE . $name] = mb_substr($field instanceof ContactExtraField && $field->type->isChoice() ? $field->optionLabel($text, $request->locale) : $text, 0, self::MAIL_MAX);
            $fields[self::LABEL . $name] = $field?->label($request->locale) ?? $name;
        }

        return $fields;
    }
}
