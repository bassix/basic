<?php

declare(strict_types=1);

namespace App\Core\Content\Infrastructure\Persistence;

use App\Core\Content\Application\Blocks\BlockStore;
use App\Core\Content\Application\ContentStore;
use App\Core\Content\Application\PagePaths;
use App\Core\Content\Application\TrustedPageWriter;
use App\Core\Content\Domain\Content;
use App\Core\Content\Domain\PageTranslation;
use App\Core\Media\Application\MediaWriteLock;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Types\Types;

final readonly class DbalTrustedPageWriter implements TrustedPageWriter
{
    public function __construct(
        private DbalPagePublication $publication,
        private PublicationDrafts $drafts,
        private PageTerms $taxonomy,
        private PageWriteScope $scope,
        private MediaWriteLock $lock,
        private Connection $db,
        private PageRemoval $removal,
        private PagePaths $paths,
        private ContentStore $contents,
        private BlockStore $blocks,
    ) {
    }

    public function remove(string $pageId): void
    {
        $page = $this->drafts->page($pageId, true);
        $entry = (string) $page['node_id'];
        $this->scope->forEntry($entry, function () use ($pageId, $entry): void {
            $root = (string) $this->db->fetchOne('SELECT tree_key FROM tree_node WHERE id = ?', [$entry], [Types::STRING]);
            $this->removal->remove($pageId, $root, $entry);
            $this->paths->rebuildRoot($root);
        });
    }

    public function removeContent(string $contentId): void
    {
        $row = $this->db->fetchAssociative('SELECT * FROM content WHERE id = ?', [$contentId], [Types::STRING]);

        if (false === $row) {
            return;
        }
        $version = (int) $row['version'];
        // Owned obsolete content may refer to another page already pruned in an earlier tree transaction.
        $this->contents->saveForSet(new Content(
            $contentId,
            (string) $row['name'],
            $this->blocks->find($contentId),
            $version + 1,
            trashed: true,
        ), $version);
        $this->contents->purge($contentId, $version + 1);
    }

    public function addTranslation(string $pageId, PageTranslation $translation): void
    {
        PageTranslationRow::insert($this->db, $pageId, $translation);
    }

    public function language(string $pageId, string $locale, string $state = 'published', ?\DateTimeImmutable $at = null): void
    {
        $this->publication->loadLanguage($pageId, $locale, $state, $at);
    }

    public function terms(string $pageId, array $categories, array $tags): void
    {
        $page = $this->drafts->page($pageId);

        if ('post' !== $page['type']) {
            EditorInput::fail('categoryIds', 'unknown');
        }
        $this->scope->forEntry((string) $page['node_id'], fn () => $this->lock->run(function () use ($pageId, $categories, $tags): void {
            $this->drafts->page($pageId);
            $categories = $this->taxonomy->valid($categories, 'category', 20, 'categoryIds');
            $tags = $this->taxonomy->valid($tags, 'tag', 100, 'tagIds');
            $this->taxonomy->replace($pageId, $categories, $tags);
        }));
    }
}
