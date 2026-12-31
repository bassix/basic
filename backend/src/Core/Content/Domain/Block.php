<?php

declare(strict_types=1);

namespace App\Core\Content\Domain;

/**
 * One block of a page (R-32-01): a stable id, a catalog type with its schema version, the values shared by all
 * languages, the values per language and the languages in which the block is not shown. Blocks do not nest.
 */
final readonly class Block
{
    /** @param array<string, mixed> $shared
     * @param array<string, array<string, mixed>> $texts by locale
     * @param list<string> $omittedIn */
    public function __construct(public string $id, public string $type, public int $version, public array $shared, public array $texts, public array $omittedIn = [], public ?\DateTimeImmutable $visibleFrom = null, public ?\DateTimeImmutable $visibleUntil = null)
    {
        if ($visibleFrom instanceof \DateTimeImmutable && $visibleUntil instanceof \DateTimeImmutable && $visibleUntil <= $visibleFrom) {
            throw new \InvalidArgumentException('Invalid visibility period.');
        }
    }

    /** @return array{id: string, type: string, version: int, shared: array<string, mixed>, translations: array<string, array<string, mixed>>, omittedIn: list<string>, visibleFrom: ?string, visibleUntil: ?string} */
    public function toArray(): array
    {
        return ['id' => $this->id, 'type' => $this->type, 'version' => $this->version, 'shared' => $this->shared, 'translations' => $this->texts, 'omittedIn' => $this->omittedIn, 'visibleFrom' => $this->visibleFrom?->format(DATE_ATOM), 'visibleUntil' => $this->visibleUntil?->format(DATE_ATOM)];
    }
}
