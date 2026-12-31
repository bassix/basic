<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

use App\Core\Blog\Application\BlogRepository;
use App\Core\Blog\Application\LanguageStateStore;
use App\Core\Blog\Domain\LanguageState;
use App\Core\Blog\Domain\LanguageStatus;
use App\Core\Blog\Domain\Post;
use App\Core\Blog\Domain\PostTranslation;
use App\Core\Shared\Application\Trees;
use App\Core\Shared\Domain\TreePosition;
use App\Core\Site\Application\NavigationRoots;
use App\Core\Site\Application\NavigationStore;
use App\Core\Site\Application\PageContentLifecycle;
use App\Core\Site\Application\PageRoutes;
use App\Core\Site\Application\PageStore;
use App\Core\Site\Domain\ManagedPage;
use App\Core\Site\Domain\NavigationEntry;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/** Internal draft-only content, placements and inert standalone history; never seeds or assigns home.
 * @phpstan-import-type Entry from QaVolumePlan */
final readonly class QaVolumePages
{
    public function __construct(private EntityManagerInterface $entities, private BlogRepository $blog, private LanguageStateStore $states, private PageContentLifecycle $lifecycle, private PageStore $pages, private NavigationStore $entries, private NavigationRoots $roots, private Trees $trees, private PageRoutes $routes, private QaVolumeMail $mail, #[Autowire('%app.content_model%')] private string $contentModel = 'v3', private ?V4QaVolumePages $v4 = null)
    {
    }

    public function preflight(QaVolumePlan $plan, QaVolumeReadProgress $progress): void
    {
        if ('v4' === $this->contentModel) {
            ($this->v4 ?? throw new \LogicException('Missing v4 QA writer.'))->preflight($plan, $progress);
            $this->historyFree($plan, $progress);

            return;
        }
        $trees = $owners = [];

        foreach ($this->roots->roots() as $root) {
            $trees[$root->id] = ['id' => $root->id, 'nodes' => array_map(static fn (TreePosition $node): array => ['id' => $node->id, 'parent' => $node->parentId], $this->trees->nodes($root->id)), 'entries' => []];

            foreach ($this->entries->entries($root->id) as $entry) {
                $trees[$root->id]['entries'][$entry->id] = $entry;
            }
        }

        if (!isset($trees[NavigationEntry::TREE])) {
            throw new \DomainException('QA volume refused: navigation is not initialized.');
        }

        foreach ($this->pages->all() as $page) {
            $owners[$page->ownerId] = $page;
        }

        foreach ($this->structure($plan) as $index => [$identity, $entry, $page, $parent]) {
            if ('complete' === $progress->state($identity)) {
                continue;
            }
            $this->free($entry, $page, $plan, $index - 1);
            $tree = &$trees[NavigationEntry::TREE];

            if (null !== $parent && !isset($tree['entries'][$parent])) {
                throw new \DomainException('QA volume refused: owned Page parent is missing.');
            }
            $tree['nodes'][] = ['id' => $entry->id, 'parent' => $parent];
            $tree['entries'][$entry->id] = $entry;

            if ($page instanceof ManagedPage) {
                $owners[$entry->id] = $page;
            }
            unset($tree);
        }

        if ([] !== PageRoutes::project(array_values($trees), $owners)['conflicts']) {
            throw new \DomainException('QA volume refused: Page route collision.');
        }
        $this->historyFree($plan, $progress);
    }

    public function load(QaVolumePlan $plan, QaVolumeProgress $progress): void
    {
        $this->preflight($plan, $progress);

        if ('v4' === $this->contentModel) {
            ($this->v4 ?? throw new \LogicException('Missing v4 QA writer.'))->load($plan, $progress);
            $this->loadHistory($plan, $progress);

            return;
        }

        foreach ($this->structure($plan) as $index => [$identity, $entry, $page, $parent]) {
            if ('complete' === $progress->state($identity)) {
                continue;
            }
            $this->lifecycle->run(fn () => $this->pages->run(fn () => $this->trees->run(NavigationEntry::TREE, fn () => $progress->database($identity, function () use ($entry, $page, $parent, $plan, $index): void {
                $this->lifecycle->fence();
                $this->pages->fence();
                $this->free($entry, $page, $plan, $index - 1);

                if ($page instanceof ManagedPage) {
                    $translations = [];
                    $number = $index - 1;

                    if (null === $page->contentId) {
                        throw new \LogicException('Missing planned Page content.');
                    }

                    foreach ($plan->metadata('content', $number) as $locale => $copy) {
                        $translations[] = new PostTranslation($plan->uuid('translation', $number . ':' . $locale), $page->contentId, $locale, $copy['title'], $copy['slug'], $copy['caption'], $copy['body']);
                    }
                    $this->blog->savePost(new Post($page->contentId, [], updatedAt: $plan->anchor, kind: 'page'), $translations);

                    foreach ($translations as $translation) {
                        $this->states->save(new LanguageState($page->contentId, $translation->locale, LanguageStatus::Draft));
                    }
                }
                $this->trees->insertChild(NavigationEntry::TREE, $entry->id, $parent);
                $this->entries->save($entry);

                if ($page instanceof ManagedPage) {
                    $this->pages->save($page);
                }
                $this->routes->paths(validateReserved: true);
            }))));
        }
        $this->loadHistory($plan, $progress);
    }

    private function loadHistory(QaVolumePlan $plan, QaVolumeProgress $progress): void
    {
        $progress->database(QaVolumePlan::OWNER . ':standalone-history', function () use ($plan, $progress): void {
            $this->historyFree($plan, $progress);

            foreach ($this->standalone($plan) as $index => $row) {
                foreach ($this->mail->records($plan, $row, $plan->labels('mail', $index + 1)[\App\Core\Blog\Domain\BlogContent::LOCALES[$index % 7]]) as $record) {
                    $this->entities->persist($record);
                }
            }
        });
    }

    /** @return list<array{string, NavigationEntry, ?ManagedPage, ?string}> */
    private function structure(QaVolumePlan $plan): array
    {
        $rows = $plan->inventories();
        $structure = [];

        foreach ($rows['group'] as $index => $row) {
            $structure[] = [$row['key'], new NavigationEntry($row['id'], $plan->labels('group', $index + 1), 'group', '', false), null, $row['links']['group'] ?? null];
        }

        foreach ($rows['content'] as $index => $row) {
            $navigation = $rows['navigation'][$index];
            $entry = new NavigationEntry($navigation['id'], $plan->labels('content', $index + 1), 'managed', $rows['placement'][$index]['id'], false);
            $slugs = array_map(static fn (array $copy): array => ['slug' => $copy['slug'], 'automatic' => false], $plan->metadata('content', $index + 1));
            $structure[] = [$row['key'], $entry, new ManagedPage($entry->targetValue, $entry->id, 'page', $entry->labels, $slugs, $row['id']), $navigation['links']['group']];
        }

        return $structure;
    }

    private function free(NavigationEntry $entry, ?ManagedPage $page, QaVolumePlan $plan, int $number): void
    {
        $db = $this->entities->getConnection();

        if (false !== $db->fetchOne('SELECT id FROM navigation_entry WHERE id = ?', [$entry->id]) || false !== $db->fetchOne('SELECT id FROM tree_node WHERE id = ?', [$entry->id]) || ($page instanceof ManagedPage && ($this->blog->post($page->contentId ?? '') instanceof Post || $this->pages->get($page->id) instanceof ManagedPage || [] !== $this->states->states($page->contentId ?? '')))) {
            throw new \DomainException('QA volume refused: Page identity collision.');
        }

        if (!$page instanceof ManagedPage) {
            return;
        }

        if (false !== $db->fetchOne('SELECT id FROM managed_page WHERE content_id = ? OR owner_id = ?', [$page->contentId, $entry->id])) {
            throw new \DomainException('QA volume refused: Page owner collision.');
        }

        foreach ($page->slugs as $locale => $slug) {
            if ($this->blog->slugUsed('posts', $locale, $slug['slug'], $page->contentId ?? '') || null !== $this->entities->find(PostTranslation::class, $plan->uuid('translation', $number . ':' . $locale))) {
                throw new \DomainException('QA volume refused: Page text collision.');
            }
        }
    }

    private function historyFree(QaVolumePlan $plan, QaVolumeReadProgress $progress): void
    {
        if ('complete' === $progress->state(QaVolumePlan::OWNER . ':standalone-history')) {
            return;
        }

        foreach ($this->standalone($plan) as $row) {
            foreach ($this->mail->records($plan, $row, $plan->labels('mail', 1)['en']) as $record) {
                if (null !== $this->entities->find($record::class, $record->id)) {
                    throw new \DomainException('QA volume refused: standalone mail collision.');
                }
            }
        }
    }

    /** @return list<Entry> */
    private function standalone(QaVolumePlan $plan): array
    {
        return array_values(array_filter($plan->inventories()['intent'], static fn (array $row): bool => 'contact-confirmation' === $row['data']['occasion']));
    }
}
