<?php

declare(strict_types=1);

namespace App\Core\Blog\Infrastructure\Persistence;

use App\Core\Blog\Application\ContentModel;
use Doctrine\DBAL\Connection;
use Symfony\Contracts\Service\ResetInterface;

/** `content.model` in `content_setting` and the staged contents in `content_upgrade_item` (both outside the ORM schema); read once per request, no row means `blocks`. */
final class DbalContentModel implements ContentModel, ResetInterface
{
    private const string NAME = 'content.model';
    private ?bool $blocks = null;

    /** @var array<string, array{blocks: bool, states: bool}>|null */
    private ?array $staged = null;

    public function __construct(private readonly Connection $connection)
    {
    }

    public function isBlocks(): bool
    {
        return $this->blocks ??= ContentModel::MARKDOWN !== $this->connection->fetchOne('SELECT value FROM content_setting WHERE name = ?', [self::NAME]);
    }

    public function switchTo(string $model): void
    {
        if (!\in_array($model, [ContentModel::MARKDOWN, ContentModel::BLOCKS], true)) {
            throw new \InvalidArgumentException('Unknown content model.');
        }
        $this->connection->delete('content_setting', ['name' => self::NAME]);
        $this->connection->insert('content_setting', ['name' => self::NAME, 'value' => $model]);
        $this->reset();
    }

    public function hidesBlocks(string $contentId): bool
    {
        return $this->staged()[$contentId]['blocks'] ?? false;
    }

    public function hidesStates(string $contentId): bool
    {
        return $this->staged()[$contentId]['states'] ?? false;
    }

    public function stagedStates(): array
    {
        return array_keys(array_filter($this->staged(), static fn (array $item): bool => $item['states']));
    }

    public function reset(): void
    {
        $this->blocks = null;
        $this->staged = null;
    }

    /** @return array<string, array{blocks: bool, states: bool}> empty once the site is on blocks */
    private function staged(): array
    {
        if ($this->isBlocks()) {
            return [];
        }

        if (null === $this->staged) {
            $this->staged = [];

            foreach ($this->connection->fetchAllAssociative('SELECT content_id, blocks, states FROM content_upgrade_item') as $row) {
                $this->staged[(string) $row['content_id']] = ['blocks' => (bool) $row['blocks'], 'states' => (bool) $row['states']];
            }
        }

        return $this->staged;
    }
}
