<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

use App\Core\Mail\Application\MailPreviews;
use App\Core\Shared\Application\SetJson;

/**
 * Optional activity.json: bounded data, no executable flows or delivery payloads.
 *
 * @phpstan-type Contact array{id: string, name: string, email: string, subject: string, message: string, locale: string, status: string, confirmation: bool, assign: bool, reply?: array{message: string, status: string}}
 * @phpstan-type Mail array{id: string, occasion: string, role: string, email: string, subject: string, status: string}
 * @phpstan-type Activity array{contacts: list<Contact>, mails: list<Mail>}
 */
final class DemoActivityData
{
    /** @return Activity */
    public static function read(string $directory): array
    {
        $root = SetJson::activityFile($directory);
        $emailField = 'email';
        $data = [
            'contacts' => SetJson::contacts($root, $emailField),
            'mails'    => SetJson::activity($root, 'mails', [$emailField => 'string', 'occasion' => 'string', 'role' => 'string', 'subject' => 'string', 'status' => 'string']),
        ];

        foreach ($data as $rows) {
            $seen = [];

            foreach ($rows as $row) {
                if (!self::key($row['id'] ?? null) || isset($seen[$row['id']])) {
                    throw new \InvalidArgumentException('Invalid or duplicate demo activity ID.');
                }
                $seen[$row['id']] = true;
            }
        }
        unset($row);

        foreach ([...$data['contacts'], ...$data['mails']] as $row) {
            $email = $row['email'] ?? null;

            if (!\is_string($email) || 1 !== preg_match('/^[a-z0-9][a-z0-9.+-]{0,100}@example\.(?:invalid|org)$/D', $email)) {
                throw new \InvalidArgumentException('Invalid activity.json: email addresses must use example.invalid or example.org.');
            }
        }
        unset($row);

        // Keep the original activity projection for callers of DemoSet::read().
        // The module validates the enquiries and owns all writes.
        foreach ($data['contacts'] as &$row) {
            $row['confirmation'] ??= false;
            $row['assign'] ??= false;
        }
        unset($row);

        foreach ($data['mails'] as $row) {
            self::oneOf($row['occasion'] ?? null, MailPreviews::TEMPLATES);
            self::oneOf($row['role'] ?? null, ['operator', 'staff', 'customer', 'system', 'visitor', 'admin-test']);
            self::oneOf($row['status'] ?? null, ['accepted', 'failed', 'bounced', 'delayed']);
            self::text($row['subject'] ?? null, 200);
        }

        /** @var Activity $validated Validated sections above. */
        $validated = ['contacts' => $data['contacts'], 'mails' => $data['mails']];

        return $validated;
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
