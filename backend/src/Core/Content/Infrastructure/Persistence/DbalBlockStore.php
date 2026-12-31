<?php

declare(strict_types=1);

namespace App\Core\Content\Infrastructure\Persistence;

use App\Core\Content\Application\Blocks\BlockStore;
use App\Core\Content\Domain\Block;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\ParameterType;

/**
 * `content_block` and `content_block_text` through DBAL (R-32-11): one row per block with its shared values, one row per
 * block and language with the translated values, so media usage and search text can be queried later. The tables are
 * outside the ORM schema (schema_filter in doctrine.yaml). A save replaces the set inside the caller's transaction.
 */
final readonly class DbalBlockStore implements BlockStore
{
    public function __construct(private Connection $connection)
    {
    }

    public function find(string $contentId): array
    {
        $rows = $this->connection->fetchAllAssociative('SELECT block_id, type, type_version, shared, omitted_in, visible_from, visible_until FROM content_block WHERE content_id = ? ORDER BY position', [$contentId]);

        if ([] === $rows) {
            return [];
        }
        $texts = [];

        foreach ($this->connection->fetchAllAssociative('SELECT t.block_id, t.locale, t.fields FROM content_block_text t JOIN content_block b ON b.block_id = t.block_id WHERE b.content_id = ? ORDER BY t.locale', [$contentId]) as $row) {
            $texts[(string) $row['block_id']][(string) $row['locale']] = $this->decode($row['fields']);
        }

        return array_map(fn (array $row): Block => new Block((string) $row['block_id'], (string) $row['type'], (int) $row['type_version'], $this->decode($row['shared']), $texts[(string) $row['block_id']] ?? [], array_values(array_map(strval(...), $this->decode($row['omitted_in']))), null === $row['visible_from'] ? null : new \DateTimeImmutable((string) $row['visible_from'], new \DateTimeZone('UTC')), null === $row['visible_until'] ? null : new \DateTimeImmutable((string) $row['visible_until'], new \DateTimeZone('UTC'))), $rows);
    }

    public function owner(string $blockId): ?string
    {
        $owner = $this->connection->fetchOne('SELECT content_id FROM content_block WHERE block_id = ?', [$blockId]);

        return false === $owner ? null : (string) $owner;
    }

    public function replace(string $contentId, array $blocks, ?string $copyOf = null, array $sourceIds = []): void
    {
        $access = [];

        foreach ($this->connection->fetchAllAssociative('SELECT block_id, access, access_groups FROM content_block WHERE content_id = ?', [$copyOf ?? $contentId]) as $row) {
            $access[(string) $row['block_id']] = ['access' => $row['access'], 'access_groups' => $row['access_groups']];
        }

        if (null !== $copyOf) {
            foreach ($blocks as $position => $block) {
                if (!array_key_exists($position, $sourceIds) || (null !== $sourceIds[$position] && !isset($access[$sourceIds[$position]]))) {
                    throw new Rejected(Rejection::StateConflict);
                }
            }
        }
        $this->connection->executeStatement('DELETE FROM content_block_text WHERE block_id IN (SELECT block_id FROM content_block WHERE content_id = ?)', [$contentId]);
        $this->connection->executeStatement('DELETE FROM content_block WHERE content_id = ?', [$contentId]);

        foreach ($blocks as $position => $block) {
            $this->connection->insert('content_block', [...($access[$sourceIds[$position] ?? $block->id] ?? []), 'block_id' => $block->id, 'content_id' => $contentId, 'position' => $position, 'type' => $block->type, 'type_version' => $block->version, 'shared' => $this->encode($block->shared), 'omitted_in' => $this->encode($block->omittedIn), 'visible_from' => $block->visibleFrom, 'visible_until' => $block->visibleUntil], ['position' => ParameterType::INTEGER, 'type_version' => ParameterType::INTEGER, 'visible_from' => 'datetime_immutable', 'visible_until' => 'datetime_immutable']);

            foreach ($block->texts as $locale => $fields) {
                $this->connection->insert('content_block_text', ['block_id' => $block->id, 'locale' => $locale, 'fields' => $this->encode($fields), 'search_text' => self::searchText($fields)]);
            }
        }
    }

    /** Text values only: identifiers and metadata never join the editorial search. */
    public static function searchText(mixed $fields): string
    {
        if (!is_array($fields)) {
            return is_string($fields) ? mb_strtolower(strip_tags($fields), 'UTF-8') : '';
        }
        $texts = [];

        foreach ($fields as $key => $value) {
            if (in_array($key, ['id', 'mediaId', 'contentId', 'pageId', 'href', 'url', 'type', 'kind'], true)) {
                continue;
            }
            $texts[] = self::searchText($value);
        }

        return implode(' ', $texts);
    }

    /** @return array<array-key, mixed> */
    private function decode(mixed $json): array
    {
        $value = \is_string($json) ? json_decode($json, true, 16) : null;

        return \is_array($value) ? $value : [];
    }

    /** @param array<array-key, mixed> $value */
    private function encode(array $value): string
    {
        return json_encode($value, \JSON_THROW_ON_ERROR|\JSON_UNESCAPED_UNICODE|\JSON_UNESCAPED_SLASHES);
    }
}
