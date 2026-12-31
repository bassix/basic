<?php

declare(strict_types=1);

namespace App\Core\Media\Domain;

use App\Core\Shared\Domain\ComposedText;

class MediaFolder
{
    public const string TREE = 'media:folders';
    public const int MAX_DEPTH = 31;
    public const int MAX_FOLDERS = 10000;

    public private(set) string $name;
    public private(set) string $nameLower;
    public private(set) string $parentScope;
    public private(set) int $version = 1;

    public function __construct(public readonly string $id, public ?self $parent, string $name, public private(set) \DateTimeImmutable $createdAt)
    {
        $this->rename($name);
        $this->parentScope = $parent->id ?? 'root';
    }

    public function rename(string $name): void
    {
        // Names are display text, never paths or HTML. Markup is retained as literal text.
        if (!mb_check_encoding($name) || 1 === preg_match('/[\p{Cc}\p{Cf}]/u', $name)) {
            throw new \DomainException('Invalid folder name.');
        }
        $raw = trim($name);
        $name = ComposedText::of($raw);

        if ('' === $name || max(mb_strlen($raw), mb_strlen($name)) > 100) {
            throw new \DomainException('Invalid folder name.');
        }
        $this->name = $name;
        $this->nameLower = mb_strtolower($name);
    }

    /** The shared tree and this uniqueness projection change in the same locked transaction. */
    public function promote(?self $parent, string $name): void
    {
        $this->rename($name);
        $this->parent = $parent;
        $this->parentScope = $parent->id ?? 'root';
        ++$this->version;
    }

    public function incrementVersion(): void
    {
        ++$this->version;
    }

    /** @return array{id: string, parentId: ?string, name: string, version: int, createdAt: string} */
    public function toItem(): array
    {
        return ['id' => $this->id, 'parentId' => $this->parent?->id, 'name' => $this->name, 'version' => $this->version, 'createdAt' => $this->createdAt->format(DATE_ATOM)];
    }
}
