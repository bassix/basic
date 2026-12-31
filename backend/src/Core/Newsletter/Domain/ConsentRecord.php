<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Domain;

/**
 * The append-only proof of one consent event (R-30-10, decision 8): when, for which purpose, which event, the version of
 * the text the visitor saw (a hash of that text), the language and the source; an imported record also holds the evidence the operator attested (source and proof text). No IP address, user agent or hash of them.
 */
class ConsentRecord
{
    public const string PURPOSE_NEWSLETTER = 'newsletter';
    public const string REQUESTED = 'requested';
    public const string CONFIRMED = 'confirmed';
    public const string WITHDRAWN = 'withdrawn';
    public const string IMPORTED = 'imported';
    public const string BLOCKED = 'blocked';
    public const string LIST_JOINED = 'list_joined';
    public const string LIST_LEFT = 'list_left';
    public const string SOURCE_FORM = 'form';
    public const string SOURCE_IMPORT = 'import';
    public const string SOURCE_ADMIN = 'admin';
    public const string SOURCE_DEMO = 'demo';

    public function __construct(
        public readonly string $id,
        public readonly string $subscriberId,
        public readonly string $purpose,
        public readonly string $event,
        public readonly string $textVersion,
        public readonly string $locale,
        public readonly string $source,
        public readonly \DateTimeImmutable $occurredAt,
        public readonly ?string $evidence = null,
    ) {
    }
}
