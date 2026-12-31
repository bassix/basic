<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

use App\Core\Content\Application\PageStructure;
use App\Core\Shared\Application\DocumentAddresses;
use App\Core\Shared\Application\DocumentWrites;
use App\Core\Shared\Application\LocalizedValues;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Trees;
use App\Core\Shared\Domain\MediaLink;
use App\Core\Shared\Domain\TreeChildPolicy;
use App\Core\Shared\Module\ModuleRegistry;
use App\Core\Site\Domain\ManagedPage;
use App\Core\Site\Domain\NavigationEntry;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;
use Symfony\Component\String\Slugger\AsciiSlugger;
use Symfony\Component\Uid\Uuid;

/** Take the route catalog lock before any media lock and the shared tree transaction. */
final readonly class WritePages
{
    public function __construct(private PageStore $pages, private PageRoutes $routes, private NavigationStore $entries, private NavigationRoots $roots, private Trees $trees, private PageContent $content, private AuthorizationCheckerInterface $authorization, private PagePlacements $placements, private StructureEntries $structure, private DocumentWrites $documents, private ?PageStructure $v4 = null, private ?\App\Core\Shared\Application\ModuleGate $modules = null, private LocalizedValues $localized = new LocalizedValues(), private ?NavigationCategoryTargets $categories = null, private ?DocumentAddresses $media = null)
    {
    }

    /** @param array<array-key, mixed> $body */
    public function save(?string $entryId, array $body, string $root): string
    {
        $this->members($body, ['revision', 'routesRevision', 'kind', 'labels', 'parentId', 'visible', 'newTab', 'target', 'page', 'content', 'confirmPaths', 'confirmMembershipRemoval', 'address']);

        foreach (['confirmPaths', 'confirmMembershipRemoval'] as $field) {
            if (array_key_exists($field, $body) && !\is_bool($body[$field])) {
                $this->invalid();
            }
        }

        return $this->mutate($body, $root, function () use ($entryId, $body, $root): string {
            $existing = null !== $entryId;
            $entryId ??= Uuid::v7()->toRfc4122();

            $stored = $existing ? $this->entry($entryId, $root) : null;
            $kind = $body['kind'] ?? null;
            $labels = $body['labels'] ?? null;

            if (!\in_array($kind, ['page', 'listing', 'group', 'link'], true) || !\is_array($labels) || !\is_bool($body['visible'] ?? null) || !\is_bool($body['newTab'] ?? null)) {
                $this->invalid();
            }
            $labels = $this->localized->map($stored->labels ?? [], $labels, 'labels');
            $names = [];

            foreach ($labels as $locale => $label) {
                if (!\is_string($locale) || !\is_string($label)) {
                    $this->invalid();
                }
                $names[$locale] = $label;
            }
            $previous = null;

            foreach ($this->pages->all() as $page) {
                if ($page->ownerId === $entryId) {
                    $previous = $page;

                    break;
                }
            }

            if (('listing' === $kind || 'listing' === $previous?->kind) && false === $this->modules?->isActive(ModuleRegistry::BLOG)) {
                throw new NotFoundHttpException();
            }

            if ($existing && array_key_exists('parentId', $body) && (null === $body['parentId'] || \is_string($body['parentId']))) {
                $this->structure->guardMove($root, $entryId, $body['parentId'], true === $this->v4?->enabled() ? $this->v4->pages($root) : []);
            }
            $oldSlugs = $previous->slugs ?? $stored->address['slugs'] ?? [];
            $addressed = $stored?->address['enabled'] ?? false;
            $changesOwner = null !== $previous
                ? !\in_array($kind, ['page', 'listing'], true)
                : 'group' !== $kind || ($body['address']['enabled'] ?? $addressed) !== $addressed;

            $willAddress = \in_array($kind, ['page', 'listing'], true)
                || ('group' === $kind && ($body['address']['enabled'] ?? $addressed));

            if ($existing && ($addressed || null !== $previous) !== $willAddress) {
                $this->structure->guardMove($root, $entryId, null, true === $this->v4?->enabled() ? $this->v4->pages($root) : [], addressChange: true);
            }

            foreach ($oldSlugs as $locale => $_) {
                if (!$this->localized->editable($locale) && $changesOwner) {
                    throw new Rejected(Rejection::RouteCollision, members: ['locale' => $locale, 'pageId' => $entryId]);
                }
            }
            $targetType = 'group';
            $targetValue = '';
            $address = null;

            if (\in_array($kind, ['page', 'listing'], true)) {
                if (!$this->authorization->isGranted('blog.write')) {
                    throw new AccessDeniedException();
                }
                $raw = $body['page'] ?? null;

                if (!\is_array($raw)) {
                    $this->invalid();
                }
                $this->members($raw, ['id', 'version', 'slugs', 'members', 'listing', 'published', 'contentMode', 'sourcePageId', 'contentId', 'includeSubListings']);

                foreach (['id', 'sourcePageId', 'contentId'] as $field) {
                    if (array_key_exists($field, $raw) && (!\is_string($raw[$field]) || !Uuid::isValid($raw[$field]))) {
                        $this->invalid();
                    }
                }

                if (array_key_exists('version', $raw) && (!\is_int($raw['version']) || $raw['version'] < 1)) {
                    $this->invalid();
                }

                if (array_key_exists('id', $raw) && $raw['id'] !== $previous?->id) {
                    $this->invalid();
                }

                if (null !== $previous && ($raw['version'] ?? null) !== $previous->version) {
                    throw new Rejected(Rejection::VersionConflict);
                }

                if (!\is_array($raw['slugs'] ?? null)) {
                    $this->invalid();
                }
                $pageNames = $this->localized->map($previous->labels ?? [], $body['labels'], 'labels');
                $slugs = $this->slugs($pageNames, $this->localized->map($previous->slugs ?? [], $raw['slugs'], 'slugs'));
                $contentId = $previous?->contentId;
                $mode = array_key_exists('contentMode', $raw) ? $raw['contentMode'] : 'new';

                if (null === $previous && \in_array($mode, ['copy', 'shared'], true)) {
                    $source = $raw['sourcePageId'] ?? null;
                    $sourcePage = \is_string($source) ? $this->pages->get($source) : null;

                    if (!$sourcePage instanceof ManagedPage || null === $sourcePage->contentId) {
                        $this->invalid();
                    }
                    $contentId = 'copy' === $mode ? $this->content->copy($sourcePage->contentId) : $sourcePage->contentId;
                } elseif ('existing' === $mode) {
                    if (!\is_string($raw['contentId'] ?? null)) {
                        $this->invalid();
                    }

                    if (null !== $previous && $contentId !== $raw['contentId']) {
                        foreach ($previous->slugs as $locale => $_) {
                            if (!$this->localized->editable($locale)) {
                                throw new Rejected(Rejection::RouteCollision, members: ['locale' => $locale, 'pageId' => $previous->id]);
                            }
                        }
                    }
                    $contentId = $raw['contentId'];
                    $this->content->admin($contentId);
                } elseif (!\in_array($mode, ['new', 'existing', 'shared', 'copy'], true)) {
                    $this->invalid();
                }

                if (\array_key_exists('content', $body)) {
                    if (!\is_array($body['content']) || 'page' !== $kind) {
                        $this->invalid();
                    }
                    $contentId = $this->content->save($contentId, null === $contentId ? $body['content'] + ['kind' => 'page'] : $body['content']);
                }

                if ('page' === $kind && null === $contentId) {
                    throw new Rejected(Rejection::Validation, violations: [['field' => 'content', 'code' => 'required']]);
                }
                $members = array_key_exists('members', $raw) ? $raw['members'] : [];

                if (!array_key_exists('members', $raw) && null !== $previous && $previous->kind === $kind) {
                    $members = $previous->members;
                }

                if (!\is_array($members) || !array_is_list($members)) {
                    $this->invalid();
                }

                foreach ($members as $member) {
                    if (!\is_string($member) || !$this->pages->get($member) instanceof ManagedPage || 'page' !== $this->pages->get($member)->kind || $member === $previous?->id) {
                        $this->invalid();
                    }
                }
                $published = array_key_exists('published', $raw) ? $raw['published'] : ($previous->published ?? false);
                $listing = array_key_exists('listing', $raw) ? $raw['listing'] : ($previous->listing ?? 'blog');

                if (!\is_bool($published) || !\is_string($listing)) {
                    $this->invalid();
                }

                if ($published !== (null !== $previous && $previous->published) && !$this->authorization->isGranted('blog.publish')) {
                    throw new AccessDeniedException();
                }
                $include = array_key_exists('includeSubListings', $raw) ? $raw['includeSubListings'] : ($previous->includeSubListings ?? true);

                if (!\is_bool($include)) {
                    $this->invalid();
                }
                $page = new ManagedPage($previous->id ?? Uuid::v7()->toRfc4122(), $entryId, $kind, $pageNames, $slugs, 'page' === $kind ? $contentId : null, $members, $listing, $published, ($previous->version ?? 0) + 1, $include);

                if (null !== $previous) {
                    $this->placements->changeKind($previous, $page, true === ($body['confirmMembershipRemoval'] ?? false));
                }
                $this->pages->save($page);
                $targetType = 'managed';
                $targetValue = $page->id;
            } else {
                if ('group' === $kind) {
                    $address = $this->address($body['address'] ?? null, $names, $stored instanceof NavigationEntry && 'group' === $stored->targetType, $stored?->address);
                } elseif (array_key_exists('address', $body)) {
                    $this->invalid();
                }

                if (null !== $previous) {
                    $this->placements->remove($entryId, true === ($body['confirmMembershipRemoval'] ?? false));
                }

                if ('link' === $kind) {
                    $target = $body['target'] ?? null;

                    if (!\is_array($target) || !\is_string($target['type'] ?? null) || !\is_string($target['value'] ?? null) || !\in_array($target['type'], ['managed', 'category', 'page', 'link'], true)) {
                        $this->invalid();
                    }
                    $targetType = $target['type'];
                    $targetValue = $target['value'];

                    if ('category' === $targetType) {
                        $unchanged = 'category' === $stored?->targetType && $stored->targetValue === $targetValue;

                        if (true !== $this->v4?->enabled() || !$this->authorization->isGranted('blog.read') || false === $this->modules?->isActive(ModuleRegistry::BLOG) || (!$unchanged && !in_array($targetValue, array_column($this->categories?->entries() ?? [], 'id'), true))) {
                            $this->invalid();
                        }
                    }

                    if ('managed' === $targetType && !(true === $this->v4?->enabled() ? $this->v4->canLink($targetValue, 'managed' === $stored?->targetType && $stored->targetValue === $targetValue) : $this->pages->get($targetValue) instanceof ManagedPage)) {
                        $this->invalid();
                    }
                }
            }
            $currentParent = null;

            if ($existing) {
                foreach ($this->trees->nodes($root) as $position) {
                    if ($position->id === $entryId) {
                        $currentParent = $position->parentId;

                        break;
                    }
                }
            }
            $parent = array_key_exists('parentId', $body) ? $body['parentId'] : $currentParent;

            if (null !== $parent) {
                if (!\is_string($parent)) {
                    $this->invalid();
                }
                $this->entry($parent, $root);
            }
            $entry = new NavigationEntry($entryId, $names, $targetType, $targetValue, $body['visible'], $body['newTab'], $address, $stored->access ?? 'everyone', $stored->accessGroups ?? [], inheritTitle: true === $this->v4?->enabled());

            if ('link' === $entry->targetType && null !== ($document = MediaLink::fieldId($entry->targetValue)) && $document !== MediaLink::fieldId($stored->targetValue ?? '') && true !== $this->media?->readyDocument($document)) {
                throw new Rejected(Rejection::Validation, violations: [['field' => 'target.value', 'code' => 'document_not_public']]);
            }

            if ($existing) {
                if ($currentParent !== $parent) {
                    $this->v4?->validateMove($entryId, $parent);
                    $this->trees->moveSubtree($root, $entryId, $parent);
                }
            } else {
                $this->trees->insertChild($root, $entryId, $parent);
            }
            $this->entries->save($entry);

            return $entryId;
        });
    }

    /** @param array<array-key, mixed> $body
     * @return array{slugs: array<string, array{slug: string, automatic: bool}>, paths: array<string, string>} */
    public function preview(array $body, string $root): array
    {
        if (!$this->authorization->isGranted('navigation.write') || !$this->authorization->isGranted('blog.read')) {
            throw new AccessDeniedException();
        }
        $this->members($body, ['labels', 'slugs', 'parentId']);
        $this->roots->require($root);
        $labels = $body['labels'] ?? null;

        if (!\is_array($labels)) {
            $this->invalid();
        }
        $names = [];

        foreach ($labels as $locale => $name) {
            if (!\is_string($locale) || !\is_string($name)) {
                $this->invalid();
            }
            $names[$locale] = $name;
        }
        $parent = $body['parentId'] ?? null;

        if (null !== $parent) {
            if (!\is_string($parent)) {
                $this->invalid();
            }
            $this->entry($parent, $root);
        }
        $slugs = $this->slugs($names, $body['slugs'] ?? null);

        try {
            new ManagedPage('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002', 'listing', $names, $slugs, null);
        } catch (\InvalidArgumentException $error) {
            throw new Rejected(Rejection::Validation, previous: $error, violations: [['field' => 'slugs', 'code' => 'invalid']]);
        }

        return ['slugs' => $slugs, 'paths' => $this->routes->proposal($root, $parent, $slugs)];
    }

    /** Place existing content (root, parent, position): the first placement creates the Page identity, later ones are extra appearances.
     * It is the same transaction, lock and revision rules as every structure save.
     *
     * @param array<array-key, mixed> $body */
    public function placeContent(string $contentId, array $body, string $root): string
    {
        $this->members($body, ['revision', 'routesRevision', 'parentId', 'beforeId', 'confirmPaths']);

        if (!$this->authorization->isGranted('blog.write')) {
            throw new AccessDeniedException();
        }

        return $this->mutate($body, $root, function () use ($contentId, $body, $root): string {
            $content = $this->content->admin($contentId);
            $parent = $body['parentId'] ?? null;
            $before = $body['beforeId'] ?? null;

            foreach ([$parent, $before] as $reference) {
                if (null !== $reference) {
                    if (!\is_string($reference)) {
                        $this->invalid();
                    }
                    $this->entry($reference, $root);
                }
            }
            $page = array_find($this->pages->all(), fn ($candidate): bool => 'page' === $candidate->kind && $candidate->contentId === $contentId);
            $entryId = Uuid::v7()->toRfc4122();

            if ($page instanceof ManagedPage) {
                $entry = new NavigationEntry($entryId, $page->labels, 'managed', $page->id);
            } else {
                $names = [];
                $input = [];

                /** @var list<array{locale: string, title: string, slug: string}> $translations */
                $translations = $content['translations'] ?? [];

                foreach ($translations as $row) {
                    $names[$row['locale']] = mb_substr(trim($row['title']), 0, 120);
                    $input[$row['locale']] = ['automatic' => false, 'slug' => $row['slug']];
                }
                $page = new ManagedPage(Uuid::v7()->toRfc4122(), $entryId, 'page', $names, $this->slugs($names, $input), $contentId);
                $this->pages->save($page);
                $entry = new NavigationEntry($entryId, $names, 'managed', $page->id);
            }
            $this->trees->insertChild($root, $entryId, $parent, $before);
            $this->entries->save($entry);

            return $entryId;
        });
    }

    /** Remove one placement of a content; the content itself and its other placements stay.
     * @param array<array-key, mixed> $body */
    public function removePlacement(string $contentId, string $entryId, array $body, string $root): void
    {
        if (!$this->authorization->isGranted('blog.write')) {
            throw new AccessDeniedException();
        }

        $this->delete($entryId, $body, $root, $contentId);
    }

    /** @param array<array-key, mixed> $body */
    public function delete(string $id, array $body, string $root, ?string $contentId = null): void
    {
        $this->members($body, ['revision', 'routesRevision', 'confirm', 'confirmPaths', 'confirmMembershipRemoval']);

        if (true !== ($body['confirm'] ?? null)) {
            $this->invalid();
        }
        // A combined revision also fails closed on servers that only understand a route digest.
        $version = null;

        if (null !== $contentId && is_string($body['routesRevision'] ?? null) && 1 === preg_match('/^([1-9][0-9]{0,8}):([a-f0-9]{64})$/D', $body['routesRevision'], $parts)) {
            $version = (int) $parts[1];
            $body['routesRevision'] = $parts[2];
        }
        $this->mutate($body, $root, function () use ($id, $root, $body, $contentId, $version): void {
            $entry = $this->entry($id, $root);
            $this->requireActiveKind($id);

            if (null !== $contentId && ('managed' !== $entry->targetType || $this->pages->get($entry->targetValue)?->contentId !== $contentId)) {
                throw new NotFoundHttpException();
            }

            if (null !== $contentId && null !== $version) {
                $this->content->assertPlacementVersion($contentId, $version);

                if (array_any($this->pages->all(), static fn (ManagedPage $page): bool => $page->contentId === $contentId && $page->id !== $entry->targetValue)) {
                    throw new Rejected(Rejection::VersionConflict);
                }
            }
            $this->structure->guardMove($root, $id, null, true === $this->v4?->enabled() ? $this->v4->pages($root) : [], true);
            $this->placements->remove($id, true === ($body['confirmMembershipRemoval'] ?? false));
            $this->trees->delete($root, $id, TreeChildPolicy::MoveUp);
            $this->entries->delete($id);
        });
    }

    /** @param array<array-key, mixed> $body */
    public function move(string $id, array $body, string $root): void
    {
        $this->members($body, ['revision', 'routesRevision', 'parentId', 'beforeId', 'confirmPaths']);
        $this->mutate($body, $root, function () use ($id, $body, $root): void {
            $this->entry($id, $root);
            $this->requireActiveKind($id);

            foreach (['parentId', 'beforeId'] as $key) {
                if (isset($body[$key])) {
                    if (!\is_string($body[$key])) {
                        $this->invalid();
                    }
                    $this->entry($body[$key], $root);
                }
            }
            $this->structure->guardMove($root, $id, $body['parentId'] ?? null, true === $this->v4?->enabled() ? $this->v4->pages($root) : []);
            $this->v4?->validateMove($id, $body['parentId'] ?? null);
            $this->trees->moveSubtree($root, $id, $body['parentId'] ?? null, $body['beforeId'] ?? null);
        });
    }

    /** @param array<array-key, mixed> $body
     * @template T
     *
     * @param callable(): T $work
     *
     * @return T */
    private function mutate(array $body, string $root, callable $work): mixed
    {
        if (!$this->authorization->isGranted('navigation.write') || !$this->authorization->isGranted('blog.read')) {
            throw new AccessDeniedException();
        }

        return $this->pages->run(function () use ($body, $root, $work): mixed {
            $this->roots->require($root);

            if (!\is_int($body['revision'] ?? null) || !\is_string($body['routesRevision'] ?? null) || !hash_equals($this->routes->revision(), $body['routesRevision'])) {
                throw new Rejected(Rejection::VersionConflict);
            }

            $transaction = fn (): mixed => $this->trees->run($root, function () use ($body, $root, $work): mixed {
                $this->pages->fence();

                if (($this->entries->revision($root) ?? 0) !== $body['revision']) {
                    throw new Rejected(Rejection::VersionConflict);
                }
                $before = $this->routes->paths();
                $publicBefore = $this->routes->paths(true);
                $contentBefore = $this->routes->contentIds();

                try {
                    $v4Before = true === $this->v4?->enabled() ? $this->v4->paths(true) : [];
                    $result = $work();
                    $this->v4?->changed($root, $v4Before, true === ($body['confirmPaths'] ?? false));
                    $this->routes->confirmChanges($before, true === ($body['confirmPaths'] ?? false), $publicBefore, $contentBefore);

                    return $result;
                } catch (\InvalidArgumentException|\DomainException $error) {
                    throw new Rejected(Rejection::Validation, previous: $error, violations: [['field' => 'page', 'code' => 'invalid']]);
                }
            });

            // A nested blog save or copy returns before the tree commits. Retain its full media lease through commit.
            if (isset($body['content']) || 'copy' === ($body['page']['contentMode'] ?? null)) {
                return $this->documents->run($transaction);
            }

            return 'link' === ($body['kind'] ?? null) ? $this->documents->run($transaction, files: false) : $transaction();
        });
    }
    private function requireActiveKind(string $entry): void
    {
        if (false === $this->modules?->isActive(ModuleRegistry::BLOG)
            && array_any($this->pages->all(), static fn (ManagedPage $page): bool => $page->ownerId === $entry && 'listing' === $page->kind)) {
            throw new NotFoundHttpException();
        }
    }

    private function entry(string $id, string $root): NavigationEntry
    {
        foreach ($this->entries->entries($root) as $entry) {
            if ($entry->id === $id) {
                return $entry;
            }
        }

        throw new NotFoundHttpException();
    }

    /** "Use name in the address": a new Group defaults to on, automatic slugs and redirect; an omitted key keeps the stored value.
     * @param array<string, string>                                                                                              $names
     * @param array{enabled: bool, slugs: array<string, array{slug: string, automatic: bool}>, mode: string, depth: string}|null $previous
     *
     * @return array{enabled: bool, slugs: array<string, array{slug: string, automatic: bool}>, mode: string, depth: string}|null */
    private function address(mixed $raw, array $names, bool $existingGroup, ?array $previous): ?array
    {
        if (null !== $raw && !\is_array($raw)) {
            $this->invalid();
        }
        $raw ??= [];
        $this->members($raw, ['enabled', 'slugs', 'mode', 'depth']);

        if ($existingGroup && [] === $raw && null === $previous) {
            return null; // A legacy Group edited without an address stays Off; the default On applies to creation only.
        }
        $enabled = $raw['enabled'] ?? $previous['enabled'] ?? !$existingGroup;
        $mode = $raw['mode'] ?? $previous['mode'] ?? 'redirect_first_child';
        $depth = $raw['depth'] ?? $previous['depth'] ?? 'first_level';
        $given = $raw['slugs'] ?? [];

        if (\is_array($given)) {
            $given = $this->localized->map($previous['slugs'] ?? [], $given, 'slugs');
        }

        if (!\is_bool($enabled) || !\in_array($mode, NavigationEntry::ADDRESS_MODES, true) || !\in_array($depth, NavigationEntry::ADDRESS_DEPTHS, true) || !\is_array($given) || [] !== array_diff(array_keys($given), array_keys($names))) {
            $this->invalid();
        }
        $input = [];

        foreach ($names as $locale => $_label) {
            $row = $given[$locale] ?? $previous['slugs'][$locale] ?? ['automatic' => true];

            if (!\is_array($row) || !\is_bool($row['automatic'] ?? null) || (!\is_string($row['slug'] ?? '') )) {
                $this->invalid();
            }
            $input[$locale] = ['automatic' => $row['automatic'], 'slug' => $row['slug'] ?? ''];
        }

        return ['enabled' => $enabled, 'slugs' => $this->slugs($names, $input), 'mode' => $mode, 'depth' => $depth];
    }

    /** @param array<string, string> $labels
     * @return array<string, array{slug: string, automatic: bool}> */
    private function slugs(array $labels, mixed $raw): array
    {
        if (!\is_array($raw) || \count($raw) !== \count($labels) || [] !== array_diff_key($raw, $labels)) {
            $this->invalid();
        }
        $result = [];

        foreach ($labels as $locale => $label) {
            $row = $raw[$locale];

            if (!\is_array($row) || !\is_bool($row['automatic'] ?? null) || !\is_string($row['slug'] ?? null)) {
                $this->invalid();
            }

            if (!$this->localized->editable($locale)) {
                $result[$locale] = ['slug' => $row['slug'], 'automatic' => $row['automatic']];

                continue;
            }
            $slug = $row['automatic'] ? new AsciiSlugger($locale)->slug($label)->lower()->toString() : strtolower(trim($row['slug']));
            $result[$locale] = ['slug' => $slug, 'automatic' => $row['automatic']];
        }

        return $result;
    }

    /** @param array<array-key, mixed> $body
     * @param list<string> $allowed */
    private function members(array $body, array $allowed): void
    {
        if ([] !== array_diff(array_keys($body), $allowed)) {
            $this->invalid();
        }
    }
    private function invalid(): never
    {
        throw new Rejected(Rejection::InvalidRequest);
    }
}
