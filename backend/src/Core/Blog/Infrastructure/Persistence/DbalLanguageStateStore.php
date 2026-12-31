<?php

declare(strict_types=1);

namespace App\Core\Blog\Infrastructure\Persistence;

use App\Core\Blog\Application\LanguageStateStore;
use App\Core\Blog\Domain\LanguageState;
use App\Core\Blog\Domain\LanguageStatus;
use App\Core\Blog\Domain\Snapshot;
use App\Core\Shared\Application\SiteLanguages;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\ParameterType;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\Persistence\ManagerRegistry;

/**
 * `content_language_state` and `content_snapshot` through DBAL (R-32-30, R-32-31); both tables are outside the ORM
 * schema (schema_filter in doctrine.yaml). Times are stored as UTC `Y-m-d H:i:s` text on all three engines, so the
 * comparisons in SQL are plain string comparisons of the same format.
 */
final readonly class DbalLanguageStateStore implements LanguageStateStore
{
    private const string FORMAT = 'Y-m-d H:i:s';

    public function __construct(private Connection $connection, private EntityManagerInterface $entities, private ManagerRegistry $registry, private SiteLanguages $languages)
    {
    }

    public function resetAfterRollback(): void
    {
        if (!$this->entities->isOpen()) {
            // DoctrineBundle resets the shared lazy manager in place, including references held by other repositories.
            $this->registry->resetManager();
        }
    }

    public function states(string $contentId): array
    {
        $states = [];

        foreach ($this->connection->fetchAllAssociative('SELECT locale, state, draft_snapshot_id, published_snapshot_id, publish_at, published_at, version, release_plan, publish_failure FROM content_language_state WHERE content_id = ? ORDER BY locale', [$contentId]) as $row) {
            /** @var array{ids: list<string>, actor: string, names?: array<string, string>}|null $plan */
            $plan = null === $row['release_plan'] ? null : json_decode((string) $row['release_plan'], true, 4, JSON_THROW_ON_ERROR);
            $states[(string) $row['locale']] = new LanguageState($contentId, (string) $row['locale'], LanguageStatus::from((string) $row['state']), null === $row['draft_snapshot_id'] ? null : (string) $row['draft_snapshot_id'], null === $row['published_snapshot_id'] ? null : (string) $row['published_snapshot_id'], $this->time($row['publish_at']), $this->time($row['published_at']), (int) $row['version'], $plan, null === $row['publish_failure'] ? null : (string) $row['publish_failure']);
        }

        return $states;
    }

    public function save(LanguageState $state): void
    {
        $this->connection->delete('content_language_state', ['content_id' => $state->contentId, 'locale' => $state->locale]);
        $this->connection->insert('content_language_state', ['content_id' => $state->contentId, 'locale' => $state->locale, 'state' => $state->status->value, 'draft_snapshot_id' => $state->draftSnapshotId, 'published_snapshot_id' => $state->publishedSnapshotId, 'publish_at' => $this->text($state->publishAt), 'published_at' => $this->text($state->publishedAt), 'version' => $state->version, 'release_plan' => null === $state->releasePlan ? null : json_encode($state->releasePlan, JSON_THROW_ON_ERROR), 'publish_failure' => $state->publishFailure], ['version' => ParameterType::INTEGER]);
    }

    public function snapshot(string $id): ?Snapshot
    {
        $row = $this->connection->fetchAssociative('SELECT * FROM content_snapshot WHERE id = ?', [$id]);

        if (false === $row) {
            return null;
        }
        $blocks = \is_string($row['blocks']) ? json_decode($row['blocks'], true, 16) : null;

        return new Snapshot((string) $row['id'], (string) $row['content_id'], (string) $row['locale'], (string) $row['kind'], \is_array($blocks) ? array_values($blocks) : [], (string) $row['title'], (string) $row['slug'], (string) $row['excerpt'], (string) $row['body_markdown'], null === $row['seo_title'] ? null : (string) $row['seo_title'], null === $row['meta_description'] ? null : (string) $row['meta_description'], (bool) $row['noindex'], (bool) $row['nofollow'], null === $row['teaser_media_id'] ? null : (string) $row['teaser_media_id'], $this->time($row['created_at']) ?? new \DateTimeImmutable('@0'), null === $row['created_by'] ? null : (string) $row['created_by'], (string) $row['digest'], null === $row['teaser_caption'] ? null : (string) $row['teaser_caption']);
    }

    public function addSnapshot(Snapshot $snapshot): void
    {
        $this->connection->insert('content_snapshot', ['id' => $snapshot->id, 'content_id' => $snapshot->contentId, 'locale' => $snapshot->locale, 'kind' => $snapshot->kind, 'blocks' => json_encode($snapshot->blocks, \JSON_THROW_ON_ERROR|\JSON_UNESCAPED_UNICODE|\JSON_UNESCAPED_SLASHES), 'title' => $snapshot->title, 'slug' => $snapshot->slug, 'excerpt' => $snapshot->excerpt, 'body_markdown' => $snapshot->bodyMarkdown, 'seo_title' => $snapshot->seoTitle, 'meta_description' => $snapshot->metaDescription, 'noindex' => $snapshot->noindex, 'nofollow' => $snapshot->nofollow, 'teaser_media_id' => $snapshot->teaserMediaId, 'teaser_caption' => $snapshot->teaserCaption, 'digest' => $snapshot->digest, 'created_at' => $this->text($snapshot->createdAt), 'created_by' => $snapshot->createdBy], ['noindex' => ParameterType::BOOLEAN, 'nofollow' => ParameterType::BOOLEAN]);
    }

    public function prune(string $contentId, string $locale, int $keep, array $protected): int
    {
        if ((bool) $this->connection->fetchOne('SELECT trashed FROM blog_post WHERE id = ?', [$contentId])) {
            return 0;
        }
        $ids = $this->connection->fetchFirstColumn('SELECT id FROM content_snapshot WHERE content_id = ? AND locale = ? ORDER BY created_at DESC, id DESC', [$contentId, $locale]);
        $drop = array_values(array_diff(array_map(strval(...), \array_slice($ids, $keep)), $protected));

        foreach (array_chunk($drop, 200) as $chunk) {
            $this->connection->executeStatement('DELETE FROM content_snapshot WHERE id IN (' . implode(',', array_fill(0, \count($chunk), '?')) . ')', $chunk);
        }

        return \count($drop);
    }

    public function purgeDiscarded(\DateTimeImmutable $cutoff): int
    {
        return (int) $this->connection->executeStatement("DELETE FROM content_snapshot WHERE created_at < ? AND locale IN (?) AND EXISTS (SELECT 1 FROM content_language_state s WHERE s.content_id = content_snapshot.content_id AND s.locale = content_snapshot.locale AND s.state IN ('absent', 'not_planned')) AND EXISTS (SELECT 1 FROM blog_post p WHERE p.id = content_snapshot.content_id AND p.trashed = ?)", [$this->text($cutoff), $this->languages->enabled(), false], [ParameterType::STRING, ArrayParameterType::STRING, ParameterType::BOOLEAN]);
    }

    public function deleteContent(string $contentId): void
    {
        $this->connection->delete('content_language_state', ['content_id' => $contentId]);
        $this->connection->delete('content_snapshot', ['content_id' => $contentId]);
    }

    public function deleteLanguage(string $contentId, string $locale): void
    {
        $this->connection->delete('content_language_state', ['content_id' => $contentId, 'locale' => $locale]);
        $this->connection->delete('content_snapshot', ['content_id' => $contentId, 'locale' => $locale]);
    }

    public function due(\DateTimeImmutable $now, ?int $limit = null): array
    {
        return array_map(static fn (array $row): array => ['contentId' => (string) $row['content_id'], 'locale' => (string) $row['locale']], $this->connection->fetchAllAssociative("SELECT s.content_id, s.locale FROM content_language_state s WHERE s.state = 'scheduled' AND s.publish_at <= ? AND s.locale IN (?) AND EXISTS (SELECT 1 FROM blog_post p WHERE p.id = s.content_id AND p.trashed = ?) ORDER BY s.publish_at, s.content_id, s.locale" . (null === $limit ? '' : ' LIMIT ' . max(1, $limit)), [$this->text($now), $this->languages->enabled(), false], [ParameterType::STRING, ArrayParameterType::STRING, ParameterType::BOOLEAN]));
    }

    public function waiting(\DateTimeImmutable $now): array
    {
        $languages = $this->languages->enabled();

        return array_map(strval(...), $this->connection->fetchFirstColumn("SELECT DISTINCT s.content_id FROM content_language_state s WHERE s.state = 'scheduled' AND s.publish_at <= ? AND s.locale IN (?) AND NOT EXISTS (SELECT 1 FROM content_language_state p WHERE p.content_id = s.content_id AND p.state = 'published' AND p.locale IN (?))", [$this->text($now), $languages, $languages], [ParameterType::STRING, ArrayParameterType::STRING, ArrayParameterType::STRING]));
    }

    public function hiddenIn(string $locale): array
    {
        return array_map(strval(...), $this->connection->fetchFirstColumn("SELECT DISTINCT s.content_id FROM content_language_state s WHERE NOT EXISTS (SELECT 1 FROM content_language_state p WHERE p.content_id = s.content_id AND p.locale = ? AND p.state = 'published' AND p.published_snapshot_id IS NOT NULL)", [$locale]));
    }

    public function publishedSlugOwner(string $locale, string $slug): ?string
    {
        $id = $this->connection->fetchOne("SELECT s.content_id FROM content_language_state s JOIN content_snapshot n ON n.id = s.published_snapshot_id WHERE s.locale = ? AND s.state = 'published' AND n.slug = ?", [$locale, $slug]);

        return false === $id ? null : (string) $id;
    }

    public function syncPost(string $contentId, \DateTimeImmutable $now): void
    {
        $published = $scheduled = [];

        foreach ($this->connection->fetchAllAssociative('SELECT state, publish_at, published_at FROM content_language_state WHERE content_id = ?', [$contentId]) as $row) {
            if ('published' === $row['state']) {
                $published[] = (string) $row['published_at'];
            } elseif ('scheduled' === $row['state']) {
                $scheduled[] = (string) $row['publish_at'];
            }
        }
        sort($published);
        sort($scheduled);
        $values = ['updated_at' => $this->text($now)];

        if ([] !== $published || [] !== $scheduled) {
            $values += ['status' => 'published', 'published_at' => [] !== $published ? $published[0] : $scheduled[0]];
        } else {
            $values += ['status' => 'draft'];
        }
        $this->connection->update('blog_post', $values, ['id' => $contentId]);
        // The Post rows are read-only entities: forget the stale copy so the next read sees the derived columns.
        $this->entities->clear();
    }

    private function text(?\DateTimeImmutable $time): ?string
    {
        return $time?->setTimezone(new \DateTimeZone('UTC'))->format(self::FORMAT);
    }

    private function time(mixed $value): ?\DateTimeImmutable
    {
        return \is_string($value) && '' !== $value ? new \DateTimeImmutable($value, new \DateTimeZone('UTC')) : null;
    }
}
