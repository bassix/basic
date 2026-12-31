<?php

declare(strict_types=1);

namespace App\Core\Content\Infrastructure\Persistence;

use App\Core\Content\Application\Blocks\BlockStore;
use App\Core\Content\Application\Blocks\BlockValidator;
use App\Core\Content\Application\ContentModel;
use App\Core\Content\Application\ContentStore;
use App\Core\Content\Domain\Block;
use App\Core\Content\Domain\Content;
use App\Core\Media\Application\MediaWriteLock;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\SiteLanguages;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\ParameterType;
use Doctrine\DBAL\Types\Types;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Uid\Uuid;

final readonly class DbalContentStore implements ContentStore
{
    public function __construct(private Connection $db, private BlockStore $blocks, private ContentModel $model, #[Autowire(service: 'app.content.block_validator')] private BlockValidator $validator, private SiteLanguages $languages, private Clock $clock, private PageWriteScope $scope, private MediaWriteLock $lock)
    {
    }

    /** @param list<string> $addedBlockIds Server generated IDs for new blocks in a section copy. */
    public function save(Content $content, int $expectedVersion, ?string $copyOf = null, array $addedBlockIds = []): void
    {
        $this->write($content, $expectedVersion, false, $copyOf, $addedBlockIds);
    }

    public function saveForSet(Content $content, ?int $expectedVersion = null): void
    {
        if (null !== $expectedVersion) {
            $this->write($content, $expectedVersion, true);

            return;
        }
        $this->db->transactional(function () use ($content): void {
            $version = $this->db->fetchOne('SELECT version FROM content WHERE id = ?', [$content->id], [Types::STRING]);
            $this->write($content, false === $version ? 0 : (int) $version, true);
        });
    }
    public function purge(string $contentId, int $expectedVersion): void
    {
        $this->model->requireV4();
        $this->scope->run('nav:main', fn () => $this->lock->run(function () use ($contentId, $expectedVersion): void {
            $record = $this->db->fetchAssociative('SELECT version, trashed FROM content WHERE id = ?', [$contentId]);

            if (false === $record) {
                throw new NotFoundHttpException();
            }

            if ((int) $record['version'] !== $expectedVersion) {
                throw new Rejected(Rejection::VersionConflict, members: ['currentVersion' => (int) $record['version']]);
            }

            if (!EditorReads::flag($record['trashed'])) {
                throw new Rejected(Rejection::StateConflict);
            }
            $placements = $this->db->fetchAllAssociative('SELECT page_id,content_id,zone,position FROM page_content WHERE page_id IN (SELECT page_id FROM page_content WHERE content_id = ?) ORDER BY page_id,zone,position', [$contentId], [Types::STRING]);
            $pages = array_values(array_unique(array_map(strval(...), array_column($placements, 'page_id'))));
            new ContentSnapshotPlacements($this->db)->remove($contentId);
            $this->db->delete('page_content', ['content_id' => $contentId]);

            $positions = [];

            foreach ($placements as $row) {
                if ($contentId !== $row['content_id']) {
                    $pageId = (string) $row['page_id'];
                    $zone = (string) $row['zone'];
                    $position = $positions[$pageId][$zone] ?? 0;

                    if ($position !== (int) $row['position']) {
                        $this->db->update('page_content', ['position' => $position], ['page_id' => $pageId, 'content_id' => $row['content_id']], ['position' => Types::INTEGER]);
                    }
                    $positions[$pageId][$zone] = $position + 1;
                }
            }

            if ([] !== $pages) {
                $this->db->executeStatement('UPDATE page SET version = version + 1, updated_at = ? WHERE id IN (?)', [$this->clock->now()->setTimezone(new \DateTimeZone('UTC')), $pages], [Types::DATETIME_IMMUTABLE, ArrayParameterType::STRING]);
            }
            $drafts = new ListDrafts($this->db, $this->clock, $this->languages);

            foreach ($pages as $pageId) {
                $drafts->page($pageId);
            }
            $this->blocks->replace($contentId, []);
            $this->db->delete('content_language_state', ['content_id' => $contentId]);
            $this->db->delete('content_snapshot', ['content_id' => $contentId]);
            $this->db->delete('content', ['id' => $contentId]);
        }));
    }

    /** @param list<string> $addedBlockIds Server generated IDs for new blocks in a section copy. */
    private function write(Content $content, int $expectedVersion, bool $forSet, ?string $copyOf = null, array $addedBlockIds = []): void
    {
        $this->model->requireV4();
        $this->db->transactional(function () use ($content, $expectedVersion, $forSet, $copyOf, $addedBlockIds): void {
            $current = $this->db->fetchAssociative('SELECT version, type FROM content WHERE id = ?', [$content->id]);

            if (0 === $expectedVersion && false !== $current) {
                throw new Rejected(Rejection::StateConflict, violations: [['field' => 'content', 'code' => 'exists']]);
            }

            if (false !== $current && $current['type'] !== $content->type) {
                throw new Rejected(Rejection::Validation, violations: [['field' => 'type', 'code' => 'immutable']]);
            }
            $input = array_map(static fn (Block $block): array => $block->toArray(), $content->blocks);
            $validated = $forSet
                ? $this->validator->validateForSet($content->id, 'page', $input)
                : $this->validator->validate($copyOf ?? $content->id, 'page', $input, writing: true);

            $sourceIds = [];

            if (null !== $copyOf) {
                if (0 !== $expectedVersion) {
                    throw new \InvalidArgumentException('A copy requires a new content.');
                }
                $sourceIds = array_map(static fn (Block $block): ?string => in_array($block->id, $addedBlockIds, true) ? null : $block->id, $validated);
                $validated = array_map(static fn (Block $block): Block => new Block(Uuid::v7()->toRfc4122(), $block->type, $block->version, $block->shared, $block->texts, $block->omittedIn, $block->visibleFrom, $block->visibleUntil), $validated);
            }

            if ([] === $validated || \count($validated) > BlockValidator::MAX_BLOCKS) {
                throw new \InvalidArgumentException('Content requires one to sixty blocks after preserving unknown types.');
            }

            if (0 === $expectedVersion) {
                $this->db->insert('content', [
                    'updated_at'    => $this->clock->now()->setTimezone(new \DateTimeZone('UTC')),
                    'id'            => $content->id,
                    'name'          => $content->name,
                    'search_name'   => mb_strtolower($content->name, 'UTF-8'),
                    'type'          => $content->type,
                    'version'       => 1,
                    'trashed'       => $content->trashed,
                    'access'        => $content->access,
                    'access_groups' => $content->accessGroups,
                ], [
                    'updated_at'    => Types::DATETIME_IMMUTABLE,
                    'version'       => Types::INTEGER,
                    'trashed'       => ParameterType::BOOLEAN,
                    'access_groups' => Types::JSON,
                ]);
            } else {
                $changed = $this->db->executeStatement(
                    'UPDATE content SET updated_at = ?, name = ?, search_name = ?, trashed = ?, access = ?, access_groups = ?, '
                    . 'version = version + 1 WHERE id = ? AND version = ? AND type = ?',
                    [
                        $this->clock->now()->setTimezone(new \DateTimeZone('UTC')),
                        $content->name,
                        mb_strtolower($content->name, 'UTF-8'),
                        $content->trashed,
                        $content->access,
                        $content->accessGroups,
                        $content->id,
                        $expectedVersion,
                        $content->type,
                    ],
                    [
                        Types::DATETIME_IMMUTABLE,
                        Types::STRING,
                        Types::STRING,
                        ParameterType::BOOLEAN,
                        Types::STRING,
                        Types::JSON,
                        Types::STRING,
                        Types::INTEGER,
                        Types::STRING,
                    ],
                );

                if (1 !== $changed) {
                    $version = $this->db->fetchOne('SELECT version FROM content WHERE id = ?', [$content->id]);

                    throw new Rejected(Rejection::VersionConflict, members: ['currentVersion' => false === $version ? null : (int) $version]);
                }
            }

            $this->blocks->replace($content->id, $validated, $copyOf, $sourceIds);
            new ListDrafts($this->db, $this->clock, $this->languages)->content($content->id, $validated);
        });
    }

}
