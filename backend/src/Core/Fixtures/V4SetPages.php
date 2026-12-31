<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

use App\Core\Content\Application\PagePaths;
use App\Core\Content\Application\PageStore;
use App\Core\Content\Application\TrustedPageWriter;
use App\Core\Content\Domain\Page;
use App\Core\Content\Domain\PageTranslation;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Shared\Application\Transaction;
use App\Core\Shared\Application\Trees;
use App\Core\Site\Application\NavigationStore;
use App\Core\Site\Application\StructureEntries;
use App\Core\Site\Domain\NavigationEntry;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Types\Types;
use Psr\Log\LoggerInterface;

/** Updates placements in one tree at a time; retained nodes keep their operator descendants.
 * @phpstan-type Placement array{
 *     root: string,
 *     entry: NavigationEntry,
 *     parent: ?string,
 *     page: ?Page,
 *     paths: array<string, string>,
 * } */
final readonly class V4SetPages
{
    /** @param list<string> $retiring */
    public function __construct(
        private Connection $db,
        private PageStore $pages,
        private TrustedPageWriter $writer,
        private StructureEntries $structure,
        private Trees $trees,
        private NavigationStore $entries,
        private PagePaths $paths,
        private SetLanguages $languages,
        private Transaction $transaction,
        private LoggerInterface $securityLogger,
        private SiteLanguages $siteLanguages,
        private array $retiring = [],
    ) {
    }

    /** @param list<Placement> $plan
     * @param array<string,array<string,PageTranslation>> $missing */
    public function place(array $plan, ?string $contact, DemoSetProgress $progress, array $missing): void
    {
        $owned = array_fill_keys([...$this->retiring, ...array_map(static fn (array $record): string => $record['entry']->id, $plan)], true);

        foreach (['nav:main', 'nav:footer'] as $root) {
            $progress->start('structure ' . $root);
            $this->paths->replaceSet($root, $this->retiring, function () use ($root, $plan, $contact, $owned, $missing): void {
                $stored = array_column($this->entries->entries($root), null, 'id');

                foreach ($plan as $record) {
                    if ($root !== $record['root']) {
                        continue;
                    }
                    $entry = $record['entry'];
                    $existing = $this->trees->subtree($root, $entry->id);
                    $before = null === $record['parent'] && 'nav:main' === $root ? $contact : null;

                    if (null === $before) {
                        // Keep operator children after the ordered set children, as on first load.
                        foreach ($this->trees->nodes($root) as $node) {
                            if ($node->parentId === $record['parent'] && !isset($owned[$node->id])) {
                                $before = $node->id;

                                break;
                            }
                        }
                    }

                    if ([] !== $existing) {
                        $this->trees->moveSubtree($root, $entry->id, $record['parent'], $before);
                        $this->entries->save($this->languages->entry($entry, $stored[$entry->id] ?? null));
                    } else {
                        $this->structure->createEntry($root, $entry, $record['parent'], $before);
                    }

                    if ($record['page'] instanceof Page) {
                        // The new placement and page pointer commit together; the former node is pruned later.
                        $this->db->update('page', ['node_id' => $entry->id], ['id' => $record['page']->id], [
                            'node_id' => Types::STRING,
                            'id'      => Types::STRING,
                        ]);
                        $this->save($record['page']);

                        // Store newly supplied disabled text without adding it to the publication plan.
                        foreach ($missing[$record['page']->id] ?? [] as $translation) {
                            $this->writer->addTranslation($record['page']->id, $translation);
                        }
                    }
                }
            });
        }
    }

    public function save(Page $page): void
    {
        $root = $this->db->fetchOne('SELECT tree_key FROM tree_node WHERE id = ?', [$page->entryId], [Types::STRING]);

        if (!\is_string($root)) {
            throw new \LogicException('A set page requires its placement.');
        }
        $this->paths->replaceSet($root, $this->retiring, fn () => $this->write($page));
    }

    /** @param callable(): void $work */
    public function publish(string $root, callable $work): void
    {
        $this->paths->replaceSet($root, $this->retiring, $work);
    }

    private function write(Page $page): void
    {
        $version = $this->db->fetchOne('SELECT version FROM page WHERE id = ?', [$page->id], [Types::STRING]);
        $expected = false === $version ? 0 : (int) $version;
        $removed = array_diff($this->siteLanguages->enabled(), array_column($page->translations, 'locale'));
        $withdrawals = 0 === $expected || [] === $removed ? [] : $this->db->fetchAllKeyValue(
            'SELECT locale, state FROM page_language_state WHERE page_id = ? AND locale IN (?) AND state IN (?, ?)',
            [$page->id, $removed, 'published', 'scheduled'],
            [Types::STRING, ArrayParameterType::STRING, Types::STRING, Types::STRING],
        );
        $this->pages->save(new Page(
            $page->id,
            $page->entryId,
            $page->translations,
            $page->contents,
            $expected + 1,
            type: $page->type,
            visibleFrom: $page->visibleFrom,
            visibleUntil: $page->visibleUntil,
            teaserMediaId: $page->teaserMediaId,
            publishedAt: $page->publishedAt,
            listingType: $page->listingType,
            members: $page->members,
            includeSubListings: $page->includeSubListings,
        ), $expected);

        foreach ($withdrawals as $locale => $from) {
            $id = $page->id;
            $this->transaction->afterCommit(fn () => $this->securityLogger->info('Content language state changed.', [
                'event'     => 'content_language_state', 'result' => 'success', 'actorId' => 'content-set',
                'contentId' => $id, 'locale' => $locale, 'from' => $from, 'to' => 'absent',
            ]));
        }
    }
}
