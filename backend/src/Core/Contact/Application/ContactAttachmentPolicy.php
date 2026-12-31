<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

use App\Core\Media\Application\DocumentCheck;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/**
 * What a build-out allows as attachments of a contact request (#1027), from the parameter `app.contact.attachments`:
 * `enabled` (the starter ships `false`), `max_files`, `max_bytes` and `types` (file extensions of documents that
 * {@see ContactAttachmentTypes} knows). Out-of-range values are clamped to the hard ceilings, so a typo can never lift a limit past
 * what the edge (nginx 21m, php 21M) and the content check accept; an unknown type fails the container build ({@see \App\Core\Contact\Infrastructure\DependencyInjection\ContactAttachmentTypesPass}) and, if the policy is built by hand, here.
 */
final readonly class ContactAttachmentPolicy
{
    public const int FILES_CEILING = 10;
    public const int BYTES_CEILING = DocumentCheck::BYTES;

    public bool $enabled;
    public int $maxFiles;
    public int $maxBytes;

    /** @var list<string> */
    public array $types;

    /** @param array<string, mixed> $settings */
    public function __construct(#[Autowire('%app.contact.attachments%')] array $settings)
    {
        $types = array_values(array_unique(array_map(
            static fn (mixed $type): string => \is_string($type) && ContactAttachmentTypes::known($extension = strtolower(ltrim($type, '.'))) ? $extension : throw new \InvalidArgumentException('Contact attachment type without a content check.'),
            \is_array($settings['types'] ?? null) ? $settings['types'] : [],
        )));
        $this->types = $types;
        $this->enabled = true === ($settings['enabled'] ?? false) && [] !== $types;
        $this->maxFiles = max(1, min(self::FILES_CEILING, \is_int($settings['max_files'] ?? null) ? $settings['max_files'] : 3));
        $this->maxBytes = max(1, min(self::BYTES_CEILING, \is_int($settings['max_bytes'] ?? null) ? $settings['max_bytes'] : 10 * 1024 * 1024));
    }

    public function allows(string $extension): bool
    {
        return \in_array(strtolower($extension), $this->types, true);
    }
}
