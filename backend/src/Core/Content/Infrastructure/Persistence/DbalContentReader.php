<?php

declare(strict_types=1);

namespace App\Core\Content\Infrastructure\Persistence;

use App\Core\Content\Application\Blocks\PublicBlocks;
use App\Core\Content\Application\ContentReader;
use App\Core\Content\Application\PageUsage;
use App\Core\Content\Application\PublishedContent;
use App\Core\Content\Domain\Block;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Types\Types;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

final readonly class DbalContentReader implements ContentReader
{
    public function __construct(private Connection $db, #[Autowire(service: 'app.content.public_blocks')] private PublicBlocks $blocks)
    {
    }

    public function published(string $contentId, string $locale): ?PublishedContent
    {
        return $this->ordered([['contentId' => $contentId, 'zone' => 'main', 'position' => 0]], $locale)[0] ?? null;
    }

    public function usages(string $contentId): array
    {
        return array_map(static fn (mixed $id): PageUsage => new PageUsage((string) $id), $this->db->fetchFirstColumn('SELECT page_id FROM page_content WHERE content_id = ? ORDER BY page_id', [$contentId]));
    }

    public function ordered(array $placements, string $locale): array
    {
        if ([] === $placements) {
            return [];
        }
        $rows = $this->db->fetchAllAssociative('SELECT c.id, s.blocks FROM content c JOIN content_language_state l ON l.content_id = c.id AND l.locale = ? AND l.state = ? JOIN content_snapshot s ON s.id = l.published_snapshot_id AND s.content_id = c.id AND s.locale = l.locale AND s.kind = l.state WHERE c.trashed = ? AND c.id IN (?)', [$locale, 'published', false, array_column($placements, 'contentId')], [Types::STRING, Types::STRING, Types::BOOLEAN, ArrayParameterType::STRING]);
        $groups = [];

        foreach ($rows as $row) {
            /** @var list<array{id: string, type: string, version: int, shared: array<string, mixed>, translations: array<string, array<string, mixed>>, omittedIn: list<string>, visibleFrom?: ?string, visibleUntil?: ?string}> $stored */
            $stored = json_decode((string) $row['blocks'], true, 32, \JSON_THROW_ON_ERROR);
            $groups[(string) $row['id']] = array_map(static fn (array $block): Block => new Block($block['id'], $block['type'], $block['version'], $block['shared'], $block['translations'], $block['omittedIn'], isset($block['visibleFrom']) ? new \DateTimeImmutable($block['visibleFrom']) : null, isset($block['visibleUntil']) ? new \DateTimeImmutable($block['visibleUntil']) : null), $stored);
        }
        $byId = $this->blocks->projectGroups($groups, $locale);
        $result = [];

        foreach ($placements as $placement) {
            if (isset($byId[$placement['contentId']])) {
                $result[] = new PublishedContent($placement['contentId'], $placement['zone'], $byId[$placement['contentId']]);
            }
        }

        return $result;
    }
}
