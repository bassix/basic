<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Identity\Domain\InvalidPassword;
use App\Core\Identity\Domain\PlainPassword;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;

/**
 * The one rule set for every new password: own change, reset and invitation (R-95-31). First the length, 8 to 128
 * characters, never truncated, before anything hashes or sends it; then the leaked-password check. A refusal is a 422
 * `validation` with one violation for the field (`required`, `too_short`, `too_long`, `compromised`); a service outage is
 * a 422 `password_check_unavailable`, so the caller changes nothing and the person may simply send the form again.
 */
final readonly class PasswordPolicy
{
    public function __construct(private LeakedPasswords $leaked)
    {
    }

    /** @throws Rejected */
    public function __invoke(string $field, #[\SensitiveParameter] mixed $password): PlainPassword
    {
        if (!\is_string($password) || '' === $password) {
            throw self::violation($field, 'required');
        }

        try {
            $plain = PlainPassword::fromString($password);
        } catch (InvalidPassword) {
            throw self::violation($field, mb_strlen($password) < PlainPassword::MIN_LENGTH ? 'too_short' : 'too_long');
        }

        try {
            $leaked = $this->leaked->isLeaked($plain);
        } catch (LeakedPasswordCheckUnavailable $exception) {
            throw new Rejected(Rejection::PasswordCheckUnavailable, previous: $exception);
        }

        return $leaked ? throw self::violation($field, 'compromised') : $plain;
    }

    public static function violation(string $field, string $code): Rejected
    {
        return new Rejected(Rejection::Validation, violations: [['field' => $field, 'code' => $code]]);
    }
}
