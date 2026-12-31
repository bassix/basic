<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

use App\Core\Shared\Application\MailConfiguration;

/**
 * One extra field of the contact form as a build-out declares it (R-31-12): name, type, whether it is required, the
 * length limit, for `select` and `radio` the allowlist of option values, and the labels for the operator mail by locale
 * (the form's own labels are Transloco keys in the frontend). It validates a submitted value by type and never names a
 * recipient, header or sender (R-95-50); a value that is not a string, carries a control character (line breaks only in a
 * textarea), is longer than the limit, or is not one of the options or the format of its type is `invalid` or `too_long`.
 */
final readonly class ContactExtraField
{
    private const array MAX_DEFAULT = [
        'text'     => 100,
        'textarea' => 2000,
        'tel'      => 30,
        'email'    => 254,
    ];

    private const string TEL = '/^\+?[0-9][0-9 ()\/.\-]{3,29}$/';

    public int $maxLength;

    /**
     * @param array<string, array<string, string>> $options option value to its labels by locale (the labels may be empty)
     * @param array<string, string>                $labels  label by locale; `en` is the fallback
     */
    public function __construct(
        public string $name,
        public ContactExtraFieldType $type = ContactExtraFieldType::Text,
        public bool $required = false,
        public array $options = [],
        public array $labels = [],
        ?int $maxLength = null,
    ) {
        if (1 !== preg_match('/^[a-z][A-Za-z0-9_]{0,31}$/', $name)) {
            throw new \InvalidArgumentException('A contact field name is a short identifier of letters, digits and "_".');
        }

        if ($type->isChoice() && [] === $options) {
            throw new \InvalidArgumentException(\sprintf('The contact field "%s" is a choice and needs options.', $name));
        }
        $this->maxLength = $maxLength ?? self::MAX_DEFAULT[$type->value] ?? 100;
    }

    /** @return array<string, mixed> the OpenAPI schema of the property under `extra` */
    public function schema(): array
    {
        $schema = ['type' => 'string', 'maxLength' => $this->maxLength];

        if ($this->type->isChoice()) {
            $schema = ['type' => 'string', 'enum' => array_map(strval(...), array_keys($this->options))];
        } elseif (ContactExtraFieldType::Email === $this->type) {
            $schema['format'] = 'email';
        }

        return $schema + ['description' => $this->required ? 'Required.' : 'Optional.'];
    }

    /** @return string|null `required`, `too_long`, `invalid` or null; never the value (R-95-37) */
    public function violation(mixed $value): ?string
    {
        if (null === $value || (\is_string($value) && '' === trim($value))) {
            return $this->required ? 'required' : null;
        }

        if (!\is_string($value)) {
            return 'invalid';
        }
        $text = trim($value);

        // 1: a control character or a Unicode line separator (single-line types); false: malformed UTF-8
        if (0 !== preg_match(ContactExtraFieldType::Textarea === $this->type ? '/[^\P{Cc}\n\r\t]/u' : '/[\p{Cc}\x{2028}\x{2029}]/u', $text)) {
            return 'invalid';
        }

        if ($this->type->isChoice()) {
            return \array_key_exists($text, $this->options) && $text === $value ? null : 'invalid';
        }

        if (mb_strlen($text) > $this->maxLength) {
            return 'too_long';
        }

        return match ($this->type) {
            ContactExtraFieldType::Email => MailConfiguration::isAddress($text) ? null : 'invalid',
            ContactExtraFieldType::Tel   => 1 === preg_match(self::TEL, $text) ? null : 'invalid',
            default                      => null,
        };
    }

    public function label(string $locale): string
    {
        return $this->labels[$locale] ?? $this->labels['en'] ?? $this->name;
    }

    /** The label of an option for the mail; an unknown value stays as it is. */
    public function optionLabel(string $value, string $locale): string
    {
        $labels = $this->options[$value] ?? [];

        return $labels[$locale] ?? $labels['en'] ?? $value;
    }
}
