<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/**
 * A mail job handed to the port MailDispatcher of the Mail context inside the transaction of the record that asks for
 * it (R-95-51, R-95-52): one recipient address, resolved by the caller at creation, the recipient role, the locale of
 * the request (an unsupported one falls back to the snapshot's default), the branding snapshot and plaintext fields
 * only. A missing operator recipient requests a failed row and never enters a queue payload. A deliverable request
 * holds no entity, request or session and survives a JSON round trip (toArray/fromArray). The address is
 * refused with CR, LF or invalid syntax before any row is written (R-95-50). `replyTo` is the visitor's address for the
 * internal roles only: the worker sets it as `Reply-To` of the operator notification and ignores it for mails to visitors.
 */
final readonly class NotificationRequest
{
    private const string IDENTIFIER = '/^[a-z0-9][a-z0-9_.-]{0,35}$/i';

    public string $address;

    public string $locale;

    /** @var array<string, string> plaintext only; the worker escapes them when rendering (R-95-53) */
    public array $fields;

    /** @param array<array-key, mixed> $fields plaintext strings keyed by name; nested arrays, objects or numeric keys are refused */
    public function __construct(
        public string $occasion,
        public string $recordId,
        public string $role,
        string|MissingOperatorRecipient $address,
        string $locale,
        public BrandingSnapshot $branding,
        array $fields = [],
        public ?string $replyTo = null,
    ) {
        foreach (['occasion' => $occasion, 'recordId' => $recordId, 'role' => $role] as $name => $value) {
            if (1 !== preg_match(self::IDENTIFIER, $value) || ('recordId' !== $name && \strlen($value) > 32)) {
                throw new \InvalidArgumentException(\sprintf('Notification request: "%s" must be a short identifier (letters, digits, "_", "-", ".").', $name));
            }
        }

        $missing = $address instanceof MissingOperatorRecipient;
        $valid = $missing ? \in_array($role, ['operator', 'system'], true) : MailConfiguration::isAddress($address);

        if (!$valid || (null !== $replyTo && !MailConfiguration::isAddress($replyTo))) {
            throw new \InvalidArgumentException('Notification request: the recipient and the reply address must be single e-mail addresses without CR or LF.');
        }
        $this->address = $missing ? '' : $address;
        $this->locale = \in_array($locale, $branding->locales, true) ? $locale : $branding->defaultLocale;
        $this->fields = $this->plaintext($fields);
    }

    /** @return array<string, mixed> */
    public function toArray(): array
    {
        return [
            'occasion' => $this->occasion,
            'recordId' => $this->recordId,
            'role'     => $this->role,
            'address'  => $this->address,
            'locale'   => $this->locale,
            'branding' => $this->branding->toArray(),
            'fields'   => $this->fields,
            'replyTo'  => $this->replyTo,
        ];
    }

    /** @param array<string, mixed> $data */
    public static function fromArray(array $data): self
    {
        $string = static fn (string $key): string => \is_string($data[$key] ?? null) ? $data[$key] : throw new \InvalidArgumentException(\sprintf('Notification request: "%s" must be a string.', $key));

        return new self($string('occasion'), $string('recordId'), $string('role'), $string('address'), $string('locale'), BrandingSnapshot::fromArray(\is_array($data['branding'] ?? null) ? $data['branding'] : []), \is_array($data['fields'] ?? null) ? $data['fields'] : [], isset($data['replyTo']) ? $string('replyTo') : null);
    }

    /**
     * Enforced at construction, not only when restoring from JSON: a request that cannot be restored must never be queued.
     *
     * @param array<array-key, mixed> $fields
     *
     * @return array<string, string>
     */
    private function plaintext(array $fields): array
    {
        $plaintext = [];

        foreach ($fields as $key => $value) {
            if (!\is_string($key) || !\is_string($value)) {
                throw new \InvalidArgumentException('Notification request: fields are plaintext strings keyed by name.');
            }
            $plaintext[$key] = $value;
        }

        return $plaintext;
    }
}
