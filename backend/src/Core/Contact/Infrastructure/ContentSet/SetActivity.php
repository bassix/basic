<?php

declare(strict_types=1);

namespace App\Core\Contact\Infrastructure\ContentSet;

use App\Core\Contact\Application\ContactSubmissionValidator;
use App\Core\Shared\Application\SetData;
use App\Core\Shared\Application\SetJson;

/**
 * @phpstan-type Contact array{id: string, name: string, email: string, subject: string, message: string, locale: string, status: string, confirmation: bool, assign: bool, reply?: array{message: string, status: string}}
 */
final readonly class SetActivity implements SetData
{
    /** @param list<Contact> $contacts */
    private function __construct(public array $contacts)
    {
    }

    /** @param list<string> $locales */
    public static function read(string $directory, array $locales): self
    {
        $rows = SetJson::contacts(SetJson::activityFile($directory), ContactSubmissionValidator::EMAIL_FIELD);
        $seen = [];

        foreach ($rows as &$row) {
            if (!self::key($row['id'] ?? null) || isset($seen[$row['id']])) {
                throw new \InvalidArgumentException('Invalid or duplicate demo activity ID.');
            }
            $seen[$row['id']] = true;

            if (!\is_string($row[ContactSubmissionValidator::EMAIL_FIELD] ?? null) || 1 !== preg_match('/^[a-z0-9][a-z0-9.+-]{0,100}@example\.(?:invalid|org)$/D', $row[ContactSubmissionValidator::EMAIL_FIELD])) {
                throw new \InvalidArgumentException('Invalid activity.json: email addresses must use example.invalid or example.org.');
            }

            if (!\in_array($row['locale'] ?? null, $locales, true)) {
                throw new \InvalidArgumentException('Invalid demo activity locale.');
            }
            self::text($row['name'] ?? null, 100);
            self::text($row['subject'] ?? null, 150);
            self::text($row['message'] ?? null, 20000, true);
            self::oneOf($row['status'] ?? null, ['new', 'read', 'done', 'spam']);
            $row['confirmation'] ??= false;
            $row['assign'] ??= false;

            if (!\is_bool($row['confirmation']) || !\is_bool($row['assign'])) {
                throw new \InvalidArgumentException('Invalid demo contact options.');
            }

            if (isset($row['reply'])) {
                if (!\is_array($row['reply']) || 'spam' === $row['status']) {
                    throw new \InvalidArgumentException('Invalid demo reply.');
                }
                self::text($row['reply']['message'] ?? null, 20000, true);
                self::oneOf($row['reply']['status'] ?? null, ['accepted', 'failed']);
            }
        }
        unset($row);

        /** @var list<Contact> $validated */
        $validated = $rows;

        return new self($validated);
    }

    private static function key(mixed $value): bool
    {
        return \is_string($value) && 1 === preg_match('/^[a-z0-9-]{1,60}$/D', $value);
    }

    /** @param list<string> $allowed */
    private static function oneOf(mixed $value, array $allowed): void
    {
        if (!\in_array($value, $allowed, true)) {
            throw new \InvalidArgumentException('Invalid demo activity state or mail kind.');
        }
    }

    private static function text(mixed $value, int $max, bool $multiline = false): void
    {
        if (!\is_string($value) || !mb_check_encoding($value, 'UTF-8') || '' === trim($value) || mb_strlen($value) > $max || 1 === preg_match($multiline ? '/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/' : '/[\x00-\x1f\x7f]/', $value)) {
            throw new \InvalidArgumentException('Invalid demo activity text.');
        }
    }
}
