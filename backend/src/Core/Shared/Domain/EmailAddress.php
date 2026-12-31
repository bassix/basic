<?php

declare(strict_types=1);

namespace App\Core\Shared\Domain;

/**
 * The login identifier of an account in its one stored form (R-32-31 step 2): whitespace removed, Unicode NFC, lowercase.
 * Plus and dot aliases stay distinct (`a+b@x.org` is not `ab@x.org`); the database constraint on the normalized value
 * makes it unique. Only the shape is checked here (one `@`, both parts present, at most 254 characters).
 */
final readonly class EmailAddress
{
    public const int MAX_LENGTH = 254;

    private function __construct(public string $value)
    {
    }

    public static function fromString(string $raw): self
    {
        $value = preg_replace('/\s+/u', '', $raw);
        $value = \is_string($value) ? \Normalizer::normalize($value, \Normalizer::FORM_C) : false;
        $value = \is_string($value) ? \Normalizer::normalize(mb_strtolower($value), \Normalizer::FORM_C) : false;

        if (!\is_string($value) || 1 !== preg_match('/^[^@]+@[^@]+$/u', $value) || mb_strlen($value) > self::MAX_LENGTH) {
            throw new InvalidEmailAddress('The e-mail address is not valid.');
        }

        return new self($value);
    }
}

// The name of this class until #2506, kept for build-outs until v4.0. It is declared here and not in a file of its own:
// PHP asks no autoloader for a `catch`, an `instanceof` or a parameter type, so the old name must be known as soon as
// an address exists.
class_alias(EmailAddress::class, 'App\\Core\\Identity\\Domain\\EmailAddress');
