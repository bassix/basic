<?php

declare(strict_types=1);

namespace App\Core\Content\Infrastructure\Persistence;

use App\Core\Content\Application\Blocks\BlockValidator;
use App\Core\Content\Application\ContentStore;
use App\Core\Content\Application\EditorTaxonomy;
use App\Core\Content\Application\PageStore;
use App\Core\Content\Application\PageStructure;
use App\Core\Content\Domain\Content;
use App\Core\Content\Domain\Page;
use App\Core\Content\Domain\PageContent;
use App\Core\Content\Domain\PageTranslation;
use App\Core\Media\Application\MediaPublication;
use App\Core\Media\Application\MediaWriteLock;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Shared\Module\ModuleRegistry;
use App\Core\Site\Application\StructureEntries;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Types\Types;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;
use Symfony\Component\Uid\Uuid;

/** One working-copy save under the route fence, tree transaction and media lock. */
final readonly class EditorWriter
{
    public function __construct(
        private Connection $db,
        private PageWriteScope $scope,
        private PageStore $pages,
        private ContentStore $contents,
        private EditorReads $read,
        private PageCopyNames $copies,
        private SiteLanguages $languages,
        private StructureEntries $structure,
        private MediaWriteLock $lock,
        #[Autowire(service: 'app.content.block_validator')]
        private BlockValidator $validator,
        private AuthorizationCheckerInterface $authorization,
        private EditorTaxonomy $taxonomy,
        private MediaPublication $media,
        private PageStructure $projection,
        private ModuleGate $modules,
        private PageTerms $terms,
        private PostCommentSettings $commentSettings,
    ) {
    }

    /** @param array<array-key, mixed> $body
     * @return array<string, mixed> */
    public function save(?string $id, array $body, ?string $copyOf = null): array
    {
        $confirmation = [];

        if (null !== $copyOf) {
            EditorInput::members($body, ['entry', 'version', 'sharedIds']);
            $copyOf = EditorInput::id($copyOf, 'id');
            $confirmation = $body;
            $body = ['type' => 'page', 'entry' => $body['entry'] ?? null];
        }
        EditorInput::members($body, [
            'version', 'entry', 'type', 'translations', 'teaserMediaId', 'visibleFrom', 'visibleUntil',
            'publishedAt', 'categoryIds', 'tagIds', 'newTags', 'contents', 'confirmPaths',
            'listingType', 'members', 'includeSubListings', 'commentsOpen',
        ]);

        if (array_key_exists('confirmPaths', $body)) {
            EditorInput::flag($body['confirmPaths'], 'confirmPaths');
        }
        $previous = null === $id ? null : $this->read->page(EditorInput::id($id, 'id'));

        if ('post' !== ($previous['type'] ?? $body['type'] ?? null)) {
            foreach (['categoryIds', 'tagIds', 'newTags'] as $field) {
                if (array_key_exists($field, $body)) {
                    EditorInput::fail($field, 'unknown');
                }
            }
        }

        if (true === ($previous['trashed'] ?? false)) {
            EditorInput::fail('id', 'trashed');
        }
        $type = $previous['type'] ?? $body['type'] ?? null;

        if ('page' !== $type && !$this->modules->isActive(ModuleRegistry::BLOG)) {
            EditorInput::fail('type', 'unavailable');
        }

        if ('listing' !== $type) {
            foreach (['listingType', 'members', 'includeSubListings'] as $field) {
                if (array_key_exists($field, $body)) {
                    EditorInput::fail($field, 'unknown');
                }
            }
        }
        $entry = $body['entry'] ?? null;

        if (null === $id) {
            if (!\is_array($entry) || !\in_array($body['type'] ?? null, ['page', 'post', 'listing'], true) || array_key_exists('version', $body)) {
                EditorInput::fail('entry', 'invalid');
            }
            EditorInput::members($entry, ['root', 'parentId', 'beforeId'], 'entry.');
            $root = EditorInput::text($entry['root'] ?? null, 'entry.root', 64, true);
        } else {
            if (array_key_exists('entry', $body) || array_key_exists('type', $body)) {
                EditorInput::fail(array_key_exists('type', $body) ? 'type' : 'entry', 'immutable');
            }
            $root = (string) ($previous['root'] ?? throw new \LogicException('A known page has a root.'));
            EditorInput::version($body['version'] ?? null, 'version');
        }
        $this->structure->requireRoot($root);
        $id ??= Uuid::v7()->toRfc4122();

        $write = function () use ($id, $body, $entry, $root, $previous, $copyOf, $confirmation): array {
            $access = null;

            if (null !== $copyOf) {
                $body += $this->copyFields($copyOf, $confirmation, isset($entry['parentId']) ? EditorInput::id($entry['parentId'], 'entry.parentId') : null);
                $access = $this->db->fetchAssociative('SELECT access, access_groups FROM page WHERE id = ?', [$copyOf]);

                if (false === $access) {
                    EditorInput::fail('id', 'unavailable');
                }
            }

            // Read again under the route/tree fence, never write from an unlocked version read.
            $stored = $this->db->fetchAssociative('SELECT * FROM page WHERE id = ?', [$id]);

            if (false !== $stored && EditorReads::flag($stored['trashed'])) {
                EditorInput::fail('id', 'unavailable');
            }
            $conflicts = [];

            if (null !== $previous && (false === $stored || (int) $stored['version'] !== $body['version'])) {
                $conflicts[] = ['scope' => 'page', 'currentVersion' => false === $stored ? 0 : (int) $stored['version']];
            }
            $raw = $body['contents'] ?? null;

            if (!\is_array($raw) || !array_is_list($raw) || \count($raw) > 20 || ('post' === ($stored['type'] ?? $body['type'] ?? null) && 1 !== \count($raw))) {
                EditorInput::fail('contents', 'invalid');
            }
            $ids = [];

            foreach ($raw as $index => $row) {
                if (!\is_array($row)) {
                    EditorInput::fail('contents.' . $index, 'invalid');
                }

                if (isset($row['contentId']) || isset($row['copyOf'])) {
                    $ids[] = EditorInput::id($row['contentId'] ?? $row['copyOf'], 'contents.' . $index . '.contentId');
                }
            }
            $records = [] === $ids ? [] : array_column($this->db->fetchAllAssociative('SELECT * FROM content WHERE id IN (?)', [$ids], [ArrayParameterType::STRING]), null, 'id');

            foreach ($raw as $index => $row) {
                if (isset($row['contentId']) && array_key_exists('version', $row)) {
                    $version = EditorInput::version($row['version'], 'contents.' . $index . '.version');
                    $record = $records[$row['contentId']] ?? null;

                    if (null !== $record && $version !== (int) $record['version']) {
                        $conflicts[] = ['scope' => 'content', 'contentId' => $row['contentId'], 'name' => (string) $record['name'], 'currentVersion' => (int) $record['version']];
                    }
                }
            }

            if ([] !== $conflicts) {
                throw new Rejected(Rejection::VersionConflict, members: ['conflicts' => $conflicts]);
            }
            $entryId = false === $stored ? Uuid::v7()->toRfc4122() : (string) $stored['node_id'];
            $translations = EditorInput::translations($body['translations'] ?? null, $this->languages, true === ($previous['home'] ?? false), $previous['translations'] ?? []);
            $from = EditorInput::date($body['visibleFrom'] ?? null, 'visibleFrom');
            $until = EditorInput::date($body['visibleUntil'] ?? null, 'visibleUntil');

            if ($from instanceof \DateTimeImmutable && $until instanceof \DateTimeImmutable && $until <= $from) {
                EditorInput::fail('visibleUntil', 'not_after_from');
            }

            $protectedLocales = false === $stored ? [] : $this->db->fetchFirstColumn('SELECT locale FROM page_language_state WHERE page_id = ? AND state IN (?, ?)', [$id, 'published', 'scheduled'], [Types::STRING, Types::STRING, Types::STRING]);
            $storedDate = null === ($stored['published_at'] ?? null) ? null : new \DateTimeImmutable((string) $stored['published_at'], new \DateTimeZone('UTC'));

            $published = array_key_exists('publishedAt', $body) ? EditorInput::date($body['publishedAt'], 'publishedAt') : $storedDate;

            // Publication can fill the date without invalidating an open editor's version.
            if (!$published instanceof \DateTimeImmutable && 'post' === ($stored['type'] ?? null) && [] !== $protectedLocales) {
                $published = $storedDate;
            }

            if ($published?->getTimestamp() !== $storedDate?->getTimestamp() && !$this->authorization->isGranted('page.publish')) {
                throw new AccessDeniedException();
            }
            $teaser = null === ($body['teaserMediaId'] ?? null) ? null : EditorInput::id($body['teaserMediaId'], 'teaserMediaId');

            if (null !== $teaser && !$this->media->readyImage($teaser)) {
                EditorInput::fail('teaserMediaId', 'invalid');
            }
            $categories = $this->terms->valid($body['categoryIds'] ?? [], 'category', 20, 'categoryIds', $previous['categoryIds'] ?? []);
            $tags = $this->terms->valid($body['tagIds'] ?? [], 'tag', 100, 'tagIds', $previous['tagIds'] ?? []);

            $canPublish = $this->authorization->isGranted('page.publish');

            // Only a state transition can withdraw a publication or cancel a schedule.
            $protected = array_filter($protectedLocales, $this->languages->allows(...));

            if ([] !== array_diff($protected, array_map(static fn (PageTranslation $row): string => $row->locale, $translations))) {
                if (!$canPublish) {
                    throw new AccessDeniedException();
                }
                EditorInput::fail('translations', 'language_in_use');
            }

            $listingType = null;
            $members = [];
            $include = true;

            if ('listing' === ($stored['type'] ?? $body['type'] ?? null)) {
                $listingType = $body['listingType'] ?? $stored['listing_type'] ?? null;
                $members = $body['members'] ?? (false === $stored ? [] : json_decode((string) $stored['members'], true, 8, \JSON_THROW_ON_ERROR));
                $include = EditorInput::flag($body['includeSubListings'] ?? (false === $stored || EditorReads::flag($stored['include_sub_listings'])), 'includeSubListings');

                if (!\in_array($listingType, ['blog', 'news'], true)) {
                    EditorInput::fail('listingType', 'invalid');
                }

                if (false !== $stored && $listingType !== $stored['listing_type']) {
                    EditorInput::fail('listingType', 'immutable');
                }

                if (!\is_array($members) || !array_is_list($members) || \count($members) > 1000 || \count(array_unique($members, \SORT_REGULAR)) !== \count($members)) {
                    EditorInput::fail('members', 'invalid');
                }

                $members = array_map(static fn (mixed $member): string => EditorInput::id($member, 'members'), $members);

                if (array_key_exists('members', $body) && [] !== $members && \count($members) !== (int) $this->db->fetchOne('SELECT COUNT(*) FROM page WHERE id IN (?) AND type = ? AND trashed = ?', [$members, 'post', false], [ArrayParameterType::STRING, Types::STRING, Types::BOOLEAN])) {
                    EditorInput::fail('members', 'unavailable');
                }

                if (false !== $stored && [] !== $protectedLocales && !$canPublish && ($members !== json_decode((string) $stored['members'], true, 8, \JSON_THROW_ON_ERROR) || $include !== EditorReads::flag($stored['include_sub_listings']))) {
                    throw new AccessDeniedException();
                }
            }

            $placements = $changes = $seen = [];

            foreach ($raw as $index => $row) {
                $path = 'contents.' . $index . '.';
                $source = $row['contentId'] ?? $row['copyOf'] ?? null;
                $record = null === $source ? null : ($records[$source] ?? null);

                if (null !== $source && null === $record) {
                    EditorInput::fail($path . 'contentId', 'unavailable');
                }

                if (null !== $record && EditorReads::flag($record['trashed'])) {
                    $attached = array_column($previous['contents'] ?? [], 'contentId');

                    if (!in_array($source, $attached, true) || array_keys($row) !== ['contentId']) {
                        EditorInput::fail($path . 'contentId', 'trashed');
                    }
                }
                $copy = array_key_exists('copyOf', $row);
                $new = array_key_exists('new', $row);
                $modified = $copy || $new || array_key_exists('blocks', $row) || array_key_exists('name', $row) || array_key_exists('version', $row);
                EditorInput::members($row, $new ? ['new'] : ($copy ? ['copyOf', 'name', 'blocks'] : ['contentId', 'version', 'name', 'blocks']), $path);

                if (!$new && !$copy && null === $source) {
                    EditorInput::fail($path . 'contentId', 'required');
                }
                $contentId = $new || $copy ? Uuid::v7()->toRfc4122() : (string) $source;

                if (isset($seen[$contentId])) {
                    EditorInput::fail($path . 'contentId', 'duplicate');
                }
                $seen[$contentId] = true;
                $placements[] = new PageContent($contentId, position: $index);

                if (!$modified) {
                    continue;
                }

                if (!$this->authorization->isGranted('content.write')) {
                    throw new AccessDeniedException();
                }
                $change = $new ? $row['new'] : $row;

                if (!\is_array($change)) {
                    EditorInput::fail($path, 'invalid');
                }

                if ($new) {
                    EditorInput::members($change, ['name', 'type', 'blocks'], $path);

                    if ('section' !== ($change['type'] ?? null)) {
                        EditorInput::fail($path . 'type', 'invalid');
                    }
                }
                $name = EditorInput::text($change['name'] ?? null, $path . 'name', 120, true);
                $expected = $new || $copy ? 0 : EditorInput::version($change['version'] ?? null, $path . 'version');
                $input = $change['blocks'] ?? null;

                $sectionSource = $copy ? (string) $source : null;
                $addedBlockIds = [];

                // A supplied ID always refers to a source block, even after its deletion.
                if ($copy && null === $copyOf && \is_array($input) && array_is_list($input) && \count($input) <= BlockValidator::MAX_BLOCKS) {
                    foreach ($input as $position => $block) {
                        if (\is_array($block) && !array_key_exists('id', $block)) {
                            $input[$position]['id'] = $addedBlockIds[] = Uuid::v7()->toRfc4122();
                        }
                    }
                }

                try {
                    $blocks = $this->validator->validate($sectionSource ?? $contentId, 'page', $input, writing: true);
                    $groups = null === $record ? [] : json_decode((string) $record['access_groups'], true, 8, \JSON_THROW_ON_ERROR);
                    $changes[] = [new Content($contentId, $name, $blocks, max(1, $expected + 1), access: (string) ($record['access'] ?? 'everyone'), accessGroups: $groups), $expected, $sectionSource, $addedBlockIds];
                } catch (Rejected $error) {
                    throw new Rejected($error->reason, previous: $error, violations: array_map(static fn (array $violation): array => [...$violation, 'field' => $path . ($violation['field'] ?? 'blocks'), 'propertyPath' => $path . ($violation['field'] ?? 'blocks')], $error->violations));
                } catch (\InvalidArgumentException) {
                    EditorInput::fail($path . 'blocks', 'invalid');
                }
            }
            $publicBefore = $this->projection->paths(true);
            $protectedPaths = [];

            if (false !== $stored && !$canPublish && [] !== $protectedLocales) {
                foreach (['visible_from' => $from, 'visible_until' => $until] as $column => $value) {
                    $old = null === $stored[$column] ? null : new \DateTimeImmutable((string) $stored[$column], new \DateTimeZone('UTC'));

                    if ($value?->getTimestamp() !== $old?->getTimestamp()) {
                        throw new AccessDeniedException();
                    }
                }
                $protectedPaths = $this->projection->paths(false)[$id] ?? [];
            }

            // Every input and CAS has been checked. The following writes share this transaction.
            if (false === $stored) {
                $parent = null === ($entry['parentId'] ?? null) ? null : EditorInput::id($entry['parentId'], 'entry.parentId');
                $before = null === ($entry['beforeId'] ?? null) ? null : EditorInput::id($entry['beforeId'], 'entry.beforeId');

                if (null !== $parent && $root !== $this->db->fetchOne('SELECT tree_key FROM tree_node WHERE id = ?', [$parent], [Types::STRING])) {
                    EditorInput::fail('entry.parentId', 'invalid');
                }

                if (null !== $before) {
                    $sibling = $this->db->fetchAssociative('SELECT tree_key, parent_id FROM tree_node WHERE id = ?', [$before], [Types::STRING]);

                    if (false === $sibling || $root !== $sibling['tree_key'] || $parent !== $sibling['parent_id']) {
                        EditorInput::fail('entry.beforeId', 'invalid');
                    }
                }

                if ('post' === ($body['type'] ?? null) && (null === $parent || 'listing' !== $this->db->fetchOne('SELECT type FROM page WHERE node_id = ? AND trashed = ?', [$parent, false], [Types::STRING, Types::BOOLEAN]))) {
                    EditorInput::fail('entry.parentId', 'listing_required');
                }
                $labels = [];

                // A page inherits the published title until Structure supplies an explicit label.
                foreach ('page' === $body['type'] ? [] : $translations as $translation) {
                    $labels[$translation->locale] = mb_substr($translation->title, 0, 120);
                }
                $this->structure->createPage($root, $entryId, $id, $labels, $parent, $before, 'post' !== $body['type']);
            }

            foreach ($changes as [$content, $expected, $sectionSource, $addedBlockIds]) {
                try {
                    $this->contents->save($content, $expected, $sectionSource, $addedBlockIds);
                } catch (Rejected $error) {
                    if (Rejection::VersionConflict !== $error->reason) {
                        throw $error;
                    }

                    throw new Rejected(Rejection::VersionConflict, previous: $error, members: ['conflicts' => [['scope' => 'content', 'contentId' => $content->id, 'name' => $content->name, 'currentVersion' => $error->members['currentVersion'] ?? 0]]]);
                }
            }

            try {
                $tags = array_values(array_unique([...$tags, ...$this->taxonomy->create($body['newTags'] ?? [], 100 - \count($tags))]));
            } catch (\InvalidArgumentException) {
                EditorInput::fail('newTags', 'invalid');
            }

            if (!$canPublish && [] !== $protectedLocales && ('post' === $stored['type']) && ([] !== array_diff($categories, $previous['categoryIds'] ?? []) || [] !== array_diff($previous['categoryIds'] ?? [], $categories) || [] !== array_diff($tags, $previous['tagIds'] ?? []) || [] !== array_diff($previous['tagIds'] ?? [], $tags))) {
                throw new AccessDeniedException();
            }
            $access ??= $stored;
            $accessGroups = false === $access ? [] : json_decode((string) $access['access_groups'], true, 8, \JSON_THROW_ON_ERROR);
            $page = new Page($id, $entryId, $translations, $placements, false === $stored ? 1 : (int) $stored['version'] + 1, (string) ($stored['type'] ?? $body['type']), visibleFrom: $from, visibleUntil: $until, teaserMediaId: $teaser, publishedAt: $published, access: (string) ($access['access'] ?? 'everyone'), accessGroups: $accessGroups, listingType: $listingType, members: $members, includeSubListings: $include);

            try {
                $this->pages->save($page, false === $stored ? 0 : (int) $stored['version']);
            } catch (Rejected $error) {
                if (Rejection::VersionConflict !== $error->reason) {
                    throw $error;
                }

                throw new Rejected(Rejection::VersionConflict, previous: $error, members: ['conflicts' => [['scope' => 'page', 'currentVersion' => $error->members['currentVersion'] ?? 0]]]);
            }

            if (!$canPublish) {
                $after = $this->projection->paths(true);

                foreach ($publicBefore as $owner => $locales) {
                    foreach ($locales as $locale => $path) {
                        if (($after[$owner][$locale] ?? null) === $path) {
                            continue;
                        }

                        throw new AccessDeniedException();
                    }
                }

                if ([] !== $protectedLocales) {
                    $storedPaths = $this->projection->paths(false)[$id] ?? [];

                    foreach ($protectedLocales as $locale) {
                        if (($protectedPaths[$locale] ?? null) !== ($storedPaths[$locale] ?? null)) {
                            throw new AccessDeniedException();
                        }
                    }
                }
            }
            $this->projection->confirmPaths($publicBefore, true === ($body['confirmPaths'] ?? false));

            $this->terms->replace($id, $categories, $tags);
            $this->commentSettings->save($id, $body, $stored);

            return $this->read->page($id);
        };

        if (null === $copyOf) {
            return $this->scope->run($root, fn (): array => $this->lock->run($write));
        }

        // Keep routes first. Deletion must see the new usages before it can accept a preview.
        return $this->structure->withRouteScope(fn (): array => $this->lock->run(fn (): array => $this->scope->run($root, $write)));
    }

    /** Resolve the confirmation under the same route and media locks as the save.
     * @param array<array-key, mixed> $confirmation
     *
     * @return array<string, mixed> */
    private function copyFields(string $source, array $confirmation, ?string $parent): array
    {
        $version = EditorInput::version($confirmation['version'] ?? null, 'version');
        $shared = $confirmation['sharedIds'] ?? null;

        if (!is_array($shared) || !array_is_list($shared) || count($shared) > 20) {
            EditorInput::fail('sharedIds', 'invalid');
        }

        foreach ($shared as $id) {
            EditorInput::id($id, 'sharedIds');
        }
        $page = $this->read->page($source);

        if (true === $page['trashed'] || 'page' !== $page['type']) {
            EditorInput::fail('id', 'unavailable');
        }
        $linked = array_filter($page['contents'], static fn (array $row): bool => $row['usedOnCount'] > 1);

        if ($page['version'] !== $version || array_column($linked, 'contentId') !== $shared) {
            throw new Rejected(Rejection::VersionConflict, members: ['conflicts' => [['scope' => 'page', 'currentVersion' => $page['version']]]]);
        }

        $translations = [];

        foreach ($page['translations'] as $row) {
            unset($row['path'], $row['parentPath'], $row['formerPaths']);

            $proposal = $this->copies->proposal($row['locale'], $row['title'], $parent);
            $row['title'] = $proposal['title'];
            $row['slugAutomatic'] = false;
            $row['slug'] = $proposal['slug'];
            $translations[] = $row;
        }

        $contents = [];

        foreach ($page['contents'] as $index => $row) {
            $id = $row['contentId'];
            $contents[] = isset($linked[$index])
                ? ['contentId' => $id]
                : ['copyOf' => $id, 'name' => $row['name'], 'blocks' => $this->read->blockRows($id)];
        }

        return ['translations' => $translations, 'teaserMediaId' => $page['teaserMediaId'], 'contents' => $contents];
    }
}
