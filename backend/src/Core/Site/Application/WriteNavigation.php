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
use App\Core\Site\Domain\NavigationEntry;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\String\Slugger\AsciiSlugger;
use Symfony\Component\Uid\Uuid;

/** Metadata and structure share the module lock, transaction and optimistic whole-menu revision. */
final readonly class WriteNavigation
{
    public function __construct(private NavigationStore $store, private Trees $trees, private NavigationCategoryTargets $categories, private NavigationRoots $roots, private PageStore $pages, private PageRoutes $paths, private PagePlacements $placements, private StructureEntries $structure, private DocumentWrites $documents, private ?PageStructure $v4 = null, private LocalizedValues $localized = new LocalizedValues(), private ?DocumentAddresses $media = null)
    {
    }

    /** @param array<array-key, mixed> $body */
    public function save(?string $id, array $body, string $root = NavigationEntry::TREE): void
    {
        $this->members($body, ['revision', 'labels', 'target', 'visible', 'newTab', 'parentId', 'confirmPaths']);
        $labels = $body['labels'] ?? null;
        $target = $body['target'] ?? null;

        if (!\is_array($labels) || !\is_array($target) || !\is_bool($body['visible'] ?? null) || !\is_bool($body['newTab'] ?? null)) {
            throw new Rejected(Rejection::InvalidRequest);
        }
        $this->members($target, ['type', 'value']);

        if (!\is_string($target['type'] ?? null) || !\is_string($target['value'] ?? null)) {
            throw new Rejected(Rejection::InvalidRequest);
        }
        $this->run($body, function () use ($id, $labels, $target, $body, $root): void {
            $stored = null === $id ? null : $this->requireEntry($id, $root);
            $names = $this->localized->map($stored->labels ?? [], $labels, 'labels');

            if (!array_all($names, static fn ($name): bool => \is_string($name))) {
                throw new Rejected(Rejection::InvalidRequest);
            }
            $entry = new NavigationEntry($id ?? Uuid::v7()->toRfc4122(), $names, $target['type'], $target['value'], $body['visible'], $body['newTab'], inheritTitle: 'managed' === $stored?->targetType && true === $this->v4?->enabled());

            if ('link' === $entry->targetType && null !== ($document = MediaLink::fieldId($entry->targetValue)) && $document !== MediaLink::fieldId($stored->targetValue ?? '') && true !== $this->media?->readyDocument($document)) {
                throw new Rejected(Rejection::Validation, violations: [['field' => 'target.value', 'code' => 'document_not_public']]);
            }

            if ('category' === $entry->targetType && !\in_array($entry->targetValue, array_column($this->categories->entries(), 'id'), true)) {
                throw new Rejected(Rejection::InvalidRequest);
            }

            if ($stored instanceof NavigationEntry) {
                if (PageRoutes::addressed($stored) && 'group' !== $entry->targetType) {
                    $this->structure->guardMove($root, $entry->id, null, true === $this->v4?->enabled() ? $this->v4->pages($root) : [], addressChange: true);
                }
                $entry = $this->keepAddress($entry, $stored);

                foreach ($this->pages->all() as $page) {
                    if ($page->ownerId === $entry->id) {
                        throw new Rejected(Rejection::Validation, violations: [['field' => 'target', 'code' => 'invalid']]);
                    }
                }

                if (\array_key_exists('parentId', $body)) {
                    $parent = $this->parent($body, $root);
                    $position = $this->trees->subtree($root, $entry->id)[0] ?? throw new Rejected(Rejection::StoreUnavailable);

                    if ($parent !== $position->parentId) {
                        $this->structure->guardMove($root, $entry->id, $parent, true === $this->v4?->enabled() ? $this->v4->pages($root) : []);
                        $this->v4?->validateMove($entry->id, $parent);
                        $this->trees->moveSubtree($root, $entry->id, $parent);
                    }
                }
            } else {
                $this->trees->insertChild($root, $entry->id, $this->parent($body, $root));
            }
            $this->store->save($entry);
        }, $root);
    }

    /** Pointer drop and keyboard move use this same operation.
     * @param array<array-key, mixed> $body */
    public function move(string $id, array $body, string $root = NavigationEntry::TREE): void
    {
        $this->members($body, ['revision', 'parentId', 'beforeId', 'confirmPaths']);
        $before = $body['beforeId'] ?? null;

        if (null !== $before && !\is_string($before)) {
            throw new Rejected(Rejection::InvalidRequest);
        }
        $this->run($body, function () use ($id, $body, $before, $root): void {
            $this->requireEntry($id, $root);

            if (null !== $before) {
                $this->requireEntry($before, $root);
            }
            $this->structure->guardMove($root, $id, $this->parent($body, $root), true === $this->v4?->enabled() ? $this->v4->pages($root) : []);
            $this->v4?->validateMove($id, $this->parent($body, $root));
            $this->trees->moveSubtree($root, $id, $this->parent($body, $root), $before);
        }, $root);
    }

    /** @param array<array-key, mixed> $body */
    public function delete(string $id, array $body, string $root = NavigationEntry::TREE): void
    {
        $this->members($body, ['revision', 'confirm', 'confirmPaths', 'confirmMembershipRemoval']);

        if (true !== ($body['confirm'] ?? null)) {
            throw new Rejected(Rejection::InvalidRequest);
        }
        $this->run($body, function () use ($id, $root, $body): void {
            $this->requireEntry($id, $root);
            $this->structure->guardMove($root, $id, null, true === $this->v4?->enabled() ? $this->v4->pages($root) : [], true);
            $this->placements->remove($id, true === ($body['confirmMembershipRemoval'] ?? false));
            $this->trees->delete($root, $id, TreeChildPolicy::MoveUp);
            $this->store->delete($id);
        }, $root);
    }

    /** @param array<array-key, mixed> $body
     * @param callable(): void $work */
    private function run(array $body, callable $work, string $root): void
    {
        if (!\is_int($body['revision'] ?? null) || $body['revision'] < 0) {
            throw new Rejected(Rejection::InvalidRequest);
        }

        try {
            $transaction = fn () => $this->trees->run($root, function () use ($body, $work, $root): void {
                $this->pages->fence();
                $this->roots->require($root);

                if ($body['revision'] !== $this->store->revision($root)) {
                    throw new Rejected(Rejection::VersionConflict);
                }
                $before = $this->paths->paths();
                $publicBefore = $this->paths->paths(true);
                $contentBefore = $this->paths->contentIds();
                $v4Before = true === $this->v4?->enabled() ? $this->v4->paths(true) : [];
                $work();
                $this->v4?->changed($root, $v4Before, true === ($body['confirmPaths'] ?? false));
                $this->paths->confirmChanges($before, true === ($body['confirmPaths'] ?? false), $publicBefore, $contentBefore);
            });
            $this->pages->run(fn (): mixed => 'link' === ($body['target']['type'] ?? null) ? $this->documents->run($transaction, files: false) : $transaction());
        } catch (\InvalidArgumentException|\DomainException) {
            throw new Rejected(Rejection::InvalidRequest);
        }
    }

    /** This older endpoint never edits the Group address; a stored one follows the labels (automatic slugs) and is otherwise kept. */
    private function keepAddress(NavigationEntry $entry, NavigationEntry $stored): NavigationEntry
    {
        if ('group' !== $entry->targetType || null === $stored->address) {
            foreach ($stored->address['slugs'] ?? [] as $locale => $_) {
                if (!$this->localized->editable($locale)) {
                    throw new Rejected(Rejection::RouteCollision, members: ['locale' => $locale, 'pageId' => $entry->id]);
                }
            }

            return new NavigationEntry($entry->id, $entry->labels, $entry->targetType, $entry->targetValue, $entry->visible, $entry->newTab, $entry->address, $stored->access, $stored->accessGroups, inheritTitle: true === $this->v4?->enabled());
        }
        $slugs = [];

        foreach ($entry->labels as $locale => $label) {
            $row = $stored->address['slugs'][$locale] ?? ['slug' => '', 'automatic' => true];
            $slugs[$locale] = $row['automatic'] && $this->localized->editable($locale) ? ['slug' => new AsciiSlugger($locale)->slug($label)->lower()->toString(), 'automatic' => true] : $row;
        }

        return new NavigationEntry($entry->id, $entry->labels, 'group', '', $entry->visible, $entry->newTab, [...$stored->address, 'slugs' => $slugs], $stored->access, $stored->accessGroups);
    }

    private function requireEntry(string $id, string $root): NavigationEntry
    {
        foreach ($this->store->entries($root) as $entry) {
            if ($entry->id === $id) {
                return $entry;
            }
        }

        throw new NotFoundHttpException();
    }

    /** @param array<array-key, mixed> $body */
    private function parent(array $body, string $root): ?string
    {
        $parent = $body['parentId'] ?? null;

        if (null !== $parent) {
            if (!\is_string($parent)) {
                throw new Rejected(Rejection::InvalidRequest);
            }
            $this->requireEntry($parent, $root);
        }

        return $parent;
    }

    /** @param array<array-key, mixed> $body
     * @param list<string> $allowed */
    private function members(array $body, array $allowed): void
    {
        if ([] !== array_diff(array_keys($body), $allowed)) {
            throw new Rejected(Rejection::InvalidRequest);
        }
    }
}
