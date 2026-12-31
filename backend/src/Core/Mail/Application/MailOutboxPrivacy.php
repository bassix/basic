<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

/** Routing roles, never address patterns, determine private recipients. */
final readonly class MailOutboxPrivacy
{
    public function __construct(private MailInternalRecipients $recipients)
    {
    }

    /** @return array{recipient?:string,recipientRole?:string} */
    public function recipient(string $address): array
    {
        return \in_array(strtolower($address), array_map(strtolower(...), $this->addresses()), true)
            ? ['recipientRole' => 'internal'] : ['recipient' => $address];
    }

    /**
     * @template T of array<array-key,mixed>
     *
     * @param T $data
     *
     * @return T
     */
    public function redact(array $data): array
    {
        $addresses = $this->addresses();
        array_walk_recursive($data, static function (mixed &$value) use ($addresses): void {
            if (\is_string($value)) {
                $value = str_ireplace($addresses, 'redacted', $value);
            }
        });

        return $data;
    }

    public static function reason(?string $reason): ?string
    {
        if ('The claim expired twice; whether the mail was sent is unknown.' === $reason) {
            return 'claim_expired_twice';
        }

        return null === $reason || 1 === preg_match('/^(?:[a-z][a-z0-9_]{0,99}|[245]\.\d{1,3}\.\d{1,3})$/D', $reason) ? $reason : 'other';
    }

    /** @return list<string> */
    private function addresses(): array
    {
        return $this->recipients->recipients();
    }
}
