<?php

declare(strict_types=1);

namespace App\Core\Content\Infrastructure\Persistence;

use App\Core\Content\Application\ContentModel;
use App\Core\Content\Application\PagePaths;
use App\Core\Content\Application\PageStore;
use App\Core\Content\Domain\Page;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\SiteLanguages;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\ParameterType;
use Doctrine\DBAL\Types\Types;

final readonly class DbalPageStore implements PageStore
{
    public function __construct(private Connection $db, private PagePaths $paths, private ContentModel $model, private SiteLanguages $languages, private Clock $clock, private PageWriteScope $scope)
    {
    }

    public function save(Page $page, int $expectedVersion): void
    {
        $this->model->requireV4();
        $this->scope->forEntry($page->entryId, function () use ($page, $expectedVersion): void {
            $current = $this->db->fetchAssociative('SELECT version, type FROM page WHERE id = ?', [$page->id]);

            if (0 === $expectedVersion && false !== $current) {
                throw new Rejected(Rejection::StateConflict, violations: [['field' => 'page', 'code' => 'exists']]);
            }

            if (false !== $current && $current['type'] !== $page->type) {
                throw new Rejected(Rejection::Validation, violations: [['field' => 'type', 'code' => 'immutable']]);
            }
            $target = $this->db->fetchOne('SELECT e.target_value FROM navigation_entry e JOIN tree_node n ON n.id = e.id WHERE e.id = ? AND e.target_type = ?', [$page->entryId, 'managed']);

            if ($target !== $page->id) {
                throw new \InvalidArgumentException('A page must own exactly one matching Structure entry.');
            }

            if (0 === $expectedVersion) {
                $this->db->insert('page', ['updated_at' => $this->clock->now()->setTimezone(new \DateTimeZone('UTC')), 'id' => $page->id, 'node_id' => $page->entryId, 'type' => $page->type, 'version' => 1, 'trashed' => $page->trashed, 'visible_from' => $page->visibleFrom?->setTimezone(new \DateTimeZone('UTC')), 'visible_until' => $page->visibleUntil?->setTimezone(new \DateTimeZone('UTC')), 'teaser_media_id' => $page->teaserMediaId, 'published_at' => $page->publishedAt?->setTimezone(new \DateTimeZone('UTC')), 'access' => $page->access, 'access_groups' => $page->accessGroups], ['updated_at' => Types::DATETIME_IMMUTABLE, 'version' => Types::INTEGER, 'trashed' => ParameterType::BOOLEAN, 'visible_from' => Types::DATETIME_IMMUTABLE, 'visible_until' => Types::DATETIME_IMMUTABLE, 'published_at' => Types::DATETIME_IMMUTABLE, 'teaser_media_id' => Types::STRING, 'access_groups' => Types::JSON]);
            } else {
                $changed = $this->db->executeStatement('UPDATE page SET updated_at = ?, trashed = ?, visible_from = ?, visible_until = ?, teaser_media_id = ?, published_at = ?, access = ?, access_groups = ?, version = version + 1 WHERE id = ? AND node_id = ? AND version = ? AND type = ?', [$this->clock->now()->setTimezone(new \DateTimeZone('UTC')), $page->trashed, $page->visibleFrom?->setTimezone(new \DateTimeZone('UTC')), $page->visibleUntil?->setTimezone(new \DateTimeZone('UTC')), $page->teaserMediaId, $page->publishedAt?->setTimezone(new \DateTimeZone('UTC')), $page->access, $page->accessGroups, $page->id, $page->entryId, $expectedVersion, $page->type], [Types::DATETIME_IMMUTABLE, ParameterType::BOOLEAN, Types::DATETIME_IMMUTABLE, Types::DATETIME_IMMUTABLE, Types::STRING, Types::DATETIME_IMMUTABLE, Types::STRING, Types::JSON, Types::STRING, Types::STRING, Types::INTEGER, Types::STRING]);

                if (1 !== $changed) {
                    $version = $this->db->fetchOne('SELECT version FROM page WHERE id = ?', [$page->id]);

                    throw new Rejected(Rejection::VersionConflict, members: ['currentVersion' => false === $version ? null : (int) $version]);
                }
            }
            $this->db->update('page', ['listing_type' => $page->listingType, 'members' => $page->members, 'include_sub_listings' => $page->includeSubListings], ['id' => $page->id], ['members' => Types::JSON, 'include_sub_listings' => Types::BOOLEAN]);
            $enabled = $this->languages->enabled();
            $locales = array_map(static fn (\App\Core\Content\Domain\PageTranslation $row): string => $row->locale, $page->translations);
            $removed = array_diff($enabled, $locales);

            // Capture implicit drafts too, before replacing the working translations.
            $discarded = 0 === $expectedVersion || [] === $removed ? [] : $this->db->fetchFirstColumn(
                'SELECT locale FROM page_translation WHERE page_id = ? AND locale IN (?)',
                [$page->id, $removed],
                [Types::STRING, ArrayParameterType::STRING]
            );
            $this->db->executeStatement('DELETE FROM page_translation WHERE page_id = ? AND locale IN (?)', [$page->id, $enabled], [Types::STRING, ArrayParameterType::STRING]);

            foreach ($page->translations as $translation) {
                if (!$this->languages->allows($translation->locale)) {
                    throw new \InvalidArgumentException('Page language is disabled.');
                }
                PageTranslationRow::insert($this->db, $page->id, $translation);
            }

            if ('post' === $page->type && [] !== $removed && 0 !== $expectedVersion) {
                new PostPublicationDate($this->db)->transition($page->id, $removed);
            }
            $this->db->executeStatement('UPDATE page_language_state SET state = ?, draft_snapshot_id = NULL, published_snapshot_id = NULL, publish_at = NULL, published_at = NULL, release_plan = NULL, publish_failure = NULL, version = version + 1 WHERE page_id = ? AND locale IN (?) AND locale NOT IN (?) AND state NOT IN (?, ?)', ['absent', $page->id, $enabled, $locales, 'absent', 'not_planned'], [Types::STRING, Types::STRING, ArrayParameterType::STRING, ArrayParameterType::STRING, Types::STRING, Types::STRING]);
            $this->db->executeStatement('DELETE FROM page_public_content WHERE page_id = ? AND locale IN (?) AND locale NOT IN (?)', [$page->id, $enabled, $locales], [Types::STRING, ArrayParameterType::STRING, ArrayParameterType::STRING]);
            $previousContents = $this->db->fetchFirstColumn('SELECT content_id FROM page_content WHERE page_id = ?', [$page->id], [Types::STRING]);

            foreach ($discarded as $locale) {
                SnapshotRetention::release($this->db, $previousContents, $locale, 'absent');
            }
            $this->db->delete('page_content', ['page_id' => $page->id]);

            foreach ($page->contents as $content) {
                $record = $this->db->fetchAssociative('SELECT trashed FROM content WHERE id = ?', [$content->contentId], [Types::STRING]);

                if (false === $record || (EditorReads::flag($record['trashed']) && !in_array($content->contentId, $previousContents, true))) {
                    throw new \InvalidArgumentException('Page content must exist and be active.');
                }
                $this->db->insert('page_content', ['page_id' => $page->id, 'content_id' => $content->contentId, 'zone' => $content->zone, 'position' => $content->position], ['position' => Types::INTEGER]);
            }
            $this->paths->rebuild($page->id);
            new ListDrafts($this->db, $this->clock, $this->languages)->page($page->id);
        });
    }
}
