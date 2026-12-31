<?php

declare(strict_types=1);

namespace App\Core\Content\Infrastructure;

use App\Core\Content\Application\Blocks\BlockMarkdown;
use App\Core\Content\Application\Blocks\BlockMediaReferences;
use App\Core\Shared\Domain\MediaLink;
use Doctrine\DBAL\Connection;

/** One shared scan of working block values and snapshots still referenced by language states. */
final readonly class StoredBlockMediaReferences implements BlockMediaReferences
{
    public function __construct(private Connection $connection, private BlockMarkdown $body)
    {
    }
    public function contentIds(string $assetId): array
    {
        $ids = [];
        // Blocks (R-32-11): the id as a quoted JSON string in a shared value or in the values of a language; a block field is never plain prose that quotes a UUID.
        $needle = '%"' . strtolower($assetId) . '"%';

        $connection = $this->connection;
        // PostgreSQL has no LIKE on json: compare the text form.
        $text = $connection->getDatabasePlatform() instanceof \Doctrine\DBAL\Platforms\PostgreSQLPlatform ? static fn (string $column): string => 'CAST(' . $column . ' AS TEXT)' : static fn (string $column): string => $column;

        foreach ($connection->fetchFirstColumn('SELECT b.content_id FROM content_block b WHERE ' . $text('b.shared') . ' LIKE ? UNION SELECT b.content_id FROM content_block b JOIN content_block_text t ON t.block_id = b.block_id WHERE ' . $text('t.fields') . ' LIKE ?', [$needle, $needle]) as $contentId) {
            $ids[(string) $contentId] = true;
        }

        // A document linked by its id in the Markdown of a field (#2598): `[label](media:<id>)`. The colon and the id are
        // not escaped in JSON, so the text form holds the target as it was typed, with or without a link title. The
        // renderer reads the id in any case of its letters, so the comparison is made in lower case. The text search only
        // finds candidates: the Markdown parser says whether the renderer makes a link of it, or it is an example in code.
        $link = '%media:' . strtolower($assetId) . '%';
        $lower = static fn (string $column): string => 'LOWER(' . $text($column) . ')';

        foreach ($connection->fetchAllAssociative('SELECT b.content_id, ' . $text('b.shared') . ' AS data FROM content_block b WHERE ' . $lower('b.shared') . ' LIKE ? UNION SELECT b.content_id, ' . $text('t.fields') . ' AS data FROM content_block b JOIN content_block_text t ON t.block_id = b.block_id WHERE ' . $lower('t.fields') . ' LIKE ?', [$link, $link]) as $row) {
            if ($this->linkUses($assetId, (string) $row['data'])) {
                $ids[(string) $row['content_id']] = true;
            }
        }

        // A gallery or image fence inside the Markdown of a block field: its quotes are escaped in the stored JSON (`\"id\"`), so the
        // quoted-id scan above misses it. Parse the string values with the same parser as a post body.
        $fence = ['%```%', '%~~~%'];

        foreach ($connection->fetchAllAssociative('SELECT b.content_id, ' . $text('b.shared') . ' AS data FROM content_block b WHERE ' . $text('b.shared') . ' LIKE ? OR ' . $text('b.shared') . ' LIKE ? UNION SELECT b.content_id, ' . $text('t.fields') . ' AS data FROM content_block b JOIN content_block_text t ON t.block_id = b.block_id WHERE ' . $text('t.fields') . ' LIKE ? OR ' . $text('t.fields') . ' LIKE ?', [...$fence, ...$fence]) as $row) {
            if ($this->fenceUses($assetId, (string) $row['data'])) {
                $ids[(string) $row['content_id']] = true;
            }
        }

        // Snapshots (R-32-63, R-32-30): a published or draft snapshot is still served or published later, so a reference only there counts as in use. Only snapshots a language state points at count: a pruned or history snapshot is not served, and the scan stays small (#1175).
        $current = '(SELECT draft_snapshot_id FROM content_language_state WHERE draft_snapshot_id IS NOT NULL UNION SELECT published_snapshot_id FROM content_language_state WHERE published_snapshot_id IS NOT NULL)';

        foreach ($connection->fetchFirstColumn('SELECT content_id FROM content_snapshot WHERE id IN ' . $current . ' AND (teaser_media_id = ? OR ' . $text('blocks') . ' LIKE ?)', [$assetId, $needle]) as $contentId) {
            $ids[(string) $contentId] = true;
        }

        // The same link in a snapshot that is still served or published later.
        foreach ($connection->fetchAllAssociative('SELECT content_id, blocks, body_markdown FROM content_snapshot WHERE id IN ' . $current . ' AND (' . $lower('blocks') . ' LIKE ? OR LOWER(body_markdown) LIKE ?)', [$link, $link]) as $snapshot) {
            if ($this->linkUses($assetId, (string) $snapshot['blocks']) || $this->links($assetId, (string) $snapshot['body_markdown'])) {
                $ids[(string) $snapshot['content_id']] = true;
            }
        }

        foreach ($connection->fetchAllAssociative('SELECT content_id, blocks FROM content_snapshot WHERE id IN ' . $current . ' AND (' . $text('blocks') . ' LIKE ? OR ' . $text('blocks') . ' LIKE ?)', $fence) as $snapshot) {
            if ($this->fenceUses($assetId, (string) $snapshot['blocks'])) {
                $ids[(string) $snapshot['content_id']] = true;
            }
        }

        foreach ($connection->fetchAllAssociative('SELECT content_id, body_markdown FROM content_snapshot WHERE id IN ' . $current . ' AND (body_markdown LIKE ? OR body_markdown LIKE ?)', ['%```%', '%~~~%']) as $snapshot) {
            if (\in_array(strtolower($assetId), $this->body->imageIds((string) $snapshot['body_markdown']), true)) {
                $ids[(string) $snapshot['content_id']] = true;
            }
        }
        ksort($ids);

        return array_keys($ids);
    }

    /** Whether a string value of the JSON document holds a fenced image or gallery of the asset (decoded, like a body). */
    private function fenceUses(string $assetId, string $json): bool
    {
        return $this->anyText($json, fn (string $text): bool => (str_contains($text, '```') || str_contains($text, '~~~')) && \in_array(strtolower($assetId), $this->body->imageIds($text), true));
    }

    /** Whether a string value of the JSON document links the asset by its id. */
    private function linkUses(string $assetId, string $json): bool
    {
        return $this->anyText($json, fn (string $text): bool => MediaLink::fieldId($text) === strtolower($assetId) || $this->links($assetId, $text));
    }

    private function links(string $assetId, string $markdown): bool
    {
        return MediaLink::standsIn($markdown, $assetId) && \in_array(strtolower($assetId), $this->body->documentIds($markdown), true);
    }

    /** @param callable(string): bool $uses asked for each decoded string value until one says yes */
    private function anyText(string $json, callable $uses): bool
    {
        try {
            $value = json_decode($json, true, 64, \JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            return false;
        }
        $found = false;

        if (\is_array($value)) {
            array_walk_recursive($value, static function (mixed $leaf) use ($uses, &$found): void {
                $found = $found || (\is_string($leaf) && $uses($leaf));
            });
        }

        return $found;
    }
}
