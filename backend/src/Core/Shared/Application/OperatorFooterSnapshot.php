<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

use App\Core\Shared\Domain\HttpsUrl;
use App\Core\Shared\Domain\PublicBaseUrl;

/** Versioned public mail content, frozen with the intent; no transport or recipient data belongs here. */
final readonly class OperatorFooterSnapshot
{
    public const int VERSION = 2;

    /**
     * @param array<string, list<string>> $lines    localized legal name, form and address
     * @param array<string, string>       $contacts released public values only
     * @param array<string, string>       $details  released legal particulars only
     * @param array<string, string>       $links    first-party legal page URLs, keyed by locale/page
     */
    public function __construct(public array $lines, public array $contacts, public array $details = [], public array $links = [])
    {
        foreach ($lines as $locale => $rows) {
            if (!\is_string($locale) || !\is_array($rows) || !array_is_list($rows)) {
                throw new \InvalidArgumentException('Invalid operator footer locale or lines.');
            }

            foreach ($rows as $row) {
                if (!\is_string($row) || '' === trim($row)) {
                    throw new \InvalidArgumentException('Operator footer lines must be nonempty strings.');
                }
            }
        }

        foreach ($contacts as $kind => $value) {
            if (!\in_array($kind, ['email', 'phone', 'mobile', 'whatsapp', 'website'], true) || !\is_string($value) || '' === trim($value) || ('website' === $kind && !HttpsUrl::isValid($value))) {
                throw new \InvalidArgumentException('Invalid public operator footer contact.');
            }
        }

        foreach ($details as $kind => $value) {
            if (!\in_array($kind, ['seat', 'owner', 'representatives', 'registerCourt', 'registerNumber', 'vatId'], true) || !\is_string($value) || '' === trim($value)) {
                throw new \InvalidArgumentException('Invalid operator footer legal detail.');
            }
        }

        foreach ($links as $key => $url) {
            if (!\is_string($key) || 1 !== preg_match('/^[a-z]{2}\/(legalNotice|privacy|terms|contactForm)$/D', $key) || !\is_string($url) || !PublicBaseUrl::isValid($url)) {
                throw new \InvalidArgumentException('Invalid operator footer legal link.');
            }
        }
    }

    /** @return array{version: int, lines: array<string, list<string>>, contacts: array<string, string>, details: array<string, string>, links: array<string, string>} */
    public function toArray(): array
    {
        return ['version' => self::VERSION, 'lines' => $this->lines, 'contacts' => $this->contacts, 'details' => $this->details, 'links' => $this->links];
    }

    /** @param array<string, mixed> $data */
    public static function fromArray(array $data): self
    {
        if (!\in_array($data['version'] ?? null, [1, self::VERSION], true) || !\is_array($data['lines'] ?? null) || !\is_array($data['contacts'] ?? null) || !\is_array($data['details'] ?? []) || !\is_array($data['links'] ?? [])) {
            throw new \InvalidArgumentException('Unsupported or invalid operator footer snapshot.');
        }

        return new self($data['lines'], $data['contacts'], $data['details'] ?? [], $data['links'] ?? []);
    }

    /** @return array{lines: list<string>, contacts: array<string, array{value: string, href: string}>, details: array<string, string>, links: array<string, string>} */
    public function view(string $locale): array
    {
        $contacts = [];

        foreach ($this->contacts as $kind => $value) {
            $digits = preg_replace('/[^0-9+]/', '', $value) ?? '';
            $digits = str_starts_with($digits, '00') ? '+' . substr($digits, 2) : $digits;

            if (\in_array($kind, ['phone', 'mobile', 'whatsapp'], true) && 1 !== preg_match('/[0-9]/', $digits)) {
                continue;
            }
            $href = match ($kind) {
                'email'    => 'mailto:' . $value,
                'website'  => $value,
                'whatsapp' => 'https://wa.me/' . str_replace('+', '', $digits),
                default    => 'tel:' . $digits,
            };
            $contacts[$kind] = ['value' => $value, 'href' => $href];
        }

        $links = [];

        foreach (['contactForm', 'legalNotice', 'privacy', 'terms'] as $page) {
            if (isset($this->links[$locale . '/' . $page])) {
                $links[$page] = $this->links[$locale . '/' . $page];
            }
        }

        return ['lines' => $this->lines[$locale] ?? [], 'contacts' => $contacts, 'details' => $this->details, 'links' => $links];
    }
}
