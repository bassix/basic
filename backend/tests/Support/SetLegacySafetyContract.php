<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Blog\Application\BlogRepository;
use App\Core\Blog\Domain\Post;
use App\Core\Fixtures\DemoSet;
use App\Core\Shared\Application\AddressHistory;
use App\Core\Shared\Application\Trees;
use App\Core\Shared\Domain\TreePosition;
use App\Core\Site\Application\PageRoutes;
use App\Core\Site\Application\PageStore;
use App\Core\Site\Application\ReadPages;
use App\Core\Site\Domain\ManagedPage;
use Doctrine\DBAL\Connection;
use Doctrine\Persistence\ManagerRegistry;
use PHPUnit\Framework\Attributes\DataProvider;

/** Legacy replacement must preserve foreign content associations and every formerly public child address. */
trait SetLegacySafetyContract
{
    public function testEditorAttachAfterPreflightRefusesPruningAndPreservesAssociationOnRetry(): void
    {
        $this->stagingSet(false);
        self::assertSame('loaded', $this->load(false));
        $child = $this->foreignPage($this->pageIdentity('about')['entry']);
        $set = DemoSet::read($this->directory, 'mini');
        $contentId = $set->uuid('content', 'retired');
        $obsoletePage = $set->uuid('page', 'retired');
        $obsoleteEntry = $set->uuid('entry:nav:footer', 'retired');
        $pages = self::getContainer()->get(PageStore::class);
        $foreign = $pages->get($child['id']);
        self::assertInstanceOf(ManagedPage::class, $foreign);
        $trees = self::getContainer()->get(Trees::class);
        $this->stagingSet(true);
        $failure = self::getContainer()->get(SetLoadFailure::class);
        $attached = false;
        $failure->arm(function (string $sql, array $params) use ($failure, $pages, $trees, $foreign, $contentId, $set, &$attached): bool {
            if (!str_starts_with($sql, 'DELETE FROM fixture_load ') || !\in_array($set->receipt, $params, true)) {
                return false;
            }
            // This write is reached only after preflight; commit the editor's attach before the loader resumes.
            $failure->disarm();
            $pages->run(fn () => $trees->run('nav:main', function () use ($pages, $foreign, $contentId): void {
                $pages->fence();
                $pages->save(new ManagedPage(
                    $foreign->id,
                    $foreign->ownerId,
                    $foreign->kind,
                    $foreign->labels,
                    $foreign->slugs,
                    $contentId,
                    version: $foreign->version + 1,
                ));
            }));
            $attached = true;

            return false;
        });

        $refusal = null;

        try {
            $this->load(true);
        } catch (\RuntimeException $error) {
            $refusal = $error;
        } finally {
            $failure->disarm();
            self::getContainer()->get(ManagerRegistry::class)->resetManager();
        }
        self::assertTrue($attached, 'The editor must attach between preflight and pruning.');
        self::assertSame($contentId, $pages->get($child['id'])?->contentId);
        self::assertSame('A set content is used by a foreign page; pruning was refused.', $refusal?->getPrevious()?->getMessage());
        self::assertInstanceOf(ManagedPage::class, $pages->get($obsoletePage));
        self::assertTrue(array_any($trees->nodes('nav:footer'), static fn (TreePosition $node): bool => $node->id === $obsoleteEntry));
        self::assertInstanceOf(Post::class, self::getContainer()->get(BlogRepository::class)->post($contentId));
        self::assertSame($child['id'], $this->publicPageId('about/foreign'));
        $beforeRetry = $this->databaseRows();

        try {
            $this->load(true);
            self::fail('Retry must preserve the editor association and refuse before writing.');
        } catch (\RuntimeException $error) {
            self::assertSame('A set content is used by a foreign page; nothing was changed.', $error->getMessage());
        }
        self::assertSame($beforeRetry, $this->databaseRows());
        self::assertSame($contentId, $pages->get($child['id'])?->contentId);
    }

    /** @return iterable<string, array{bool, string}> */
    public static function sharedContentCases(): iterable
    {
        yield 'obsolete before pruning' => [false, 'retired'];

        yield 'obsolete after interrupted pruning' => [true, 'retired'];

        yield 'retained' => [false, 'about'];
    }

    #[DataProvider('sharedContentCases')]
    public function testForeignSetContentUsageRefusesBeforeWritesIncludingPruneRetry(bool $interrupted, string $key): void
    {
        $this->stagingSet(false);
        self::assertSame('loaded', $this->load(false));
        $this->stagingSet(true);

        if ($interrupted) {
            $this->interruptedLoad($this->stageMatcher('prune'));
        }
        $child = $this->foreignPage($this->pageIdentity('about')['entry']);
        $set = DemoSet::read($this->directory, 'mini');
        $contentId = $set->uuid('content', $key);
        $pages = self::getContainer()->get(PageStore::class);
        $foreign = $pages->get($child['id']);
        self::assertInstanceOf(ManagedPage::class, $foreign);
        $trees = self::getContainer()->get(Trees::class);
        $pages->run(fn () => $trees->run('nav:main', function () use ($pages, $foreign, $contentId): void {
            $pages->fence();
            $pages->save(new ManagedPage(
                $foreign->id,
                $foreign->ownerId,
                $foreign->kind,
                $foreign->labels,
                $foreign->slugs,
                $contentId,
            ));
        }));
        $before = $this->databaseRows();

        for ($attempt = 0; $attempt < 2; ++$attempt) {
            try {
                $this->load(true);
                self::fail('A foreign placement must refuse before any set write.');
            } catch (\RuntimeException $error) {
                self::assertSame('A set content is used by a foreign page; nothing was changed.', $error->getMessage());
            }
            self::assertSame($before, $this->databaseRows());
            self::assertSame($contentId, $pages->get($child['id'])?->contentId);
            self::assertSame($child['id'], $this->publicPageId('about/foreign'));
        }
    }

    /** @return iterable<string, array{string, 'settings'|'prune'|'history'}> */
    public static function parentChanges(): iterable
    {
        yield 'rename, later settings failure' => ['rename', 'settings'];

        yield 'move, later settings failure' => ['move', 'settings'];

        yield 'promotion, later content prune failure' => ['remove', 'prune'];

        yield 'rename, history rolls back with tree' => ['rename', 'history'];

        yield 'promotion, history rolls back with tree' => ['remove', 'history'];
    }

    /** @param 'settings'|'prune'|'history' $failure */
    #[DataProvider('parentChanges')]
    public function testParentAddressChangesRecordRedirectsThroughFailureAndRetry(string $change, string $failure): void
    {
        $this->stagingSet(false);
        $file = $this->directory . '/mini/set.json';
        $manifest = json_decode((string) file_get_contents($file), true, 32, \JSON_THROW_ON_ERROR);
        $parent = ['id' => 'parent', 'type' => 'group', 'labels' => ['en' => 'Parent']];
        $manifest['header'][] = $parent;
        file_put_contents($file, json_encode($manifest, \JSON_THROW_ON_ERROR));
        self::assertSame('loaded', $this->load(false));
        $set = DemoSet::read($this->directory, 'mini');
        $parentId = $set->uuid('entry:nav:main', 'parent');
        $child = $this->foreignPage($parentId);
        self::assertSame($child['id'], $this->publicPageId('parent/foreign'));
        $this->stagingSet(true);
        $manifest = json_decode((string) file_get_contents($file), true, 32, \JSON_THROW_ON_ERROR);

        if ('rename' === $change) {
            $manifest['header'][] = [...$parent, 'labels' => ['en' => 'Renamed']];
        } elseif ('move' === $change) {
            $manifest['header'][] = ['id' => 'outer', 'type' => 'group', 'labels' => ['en' => 'Outer'], 'children' => [$parent]];
        }
        file_put_contents($file, json_encode($manifest, \JSON_THROW_ON_ERROR));
        $matcher = 'history' === $failure
            ? static fn (string $sql, array $params): bool => str_starts_with($sql, 'INSERT INTO public_address ')
                && \in_array('parent/foreign', $params, true)
            : $this->stageMatcher($failure);
        $this->interruptedLoad($matcher);
        $destination = match ($change) {
            'rename' => 'renamed/foreign',
            'move'   => 'outer/parent/foreign',
            default  => 'foreign',
        };

        if ('history' === $failure) {
            self::assertSame($child['id'], $this->publicPageId('parent/foreign'));
            self::assertNull(self::getContainer()->get(AddressHistory::class)->get('page', 'en', 'parent/foreign'));
        } else {
            $this->assertChildRedirect($child['id'], $destination);
        }
        self::assertSame('replaced', $this->load(true));
        $this->assertChildRedirect($child['id'], $destination);
        $history = self::getContainer()->get(Connection::class)->fetchAllAssociative('SELECT * FROM public_address ORDER BY id');
        self::assertSame('replaced', $this->load(true));
        $this->assertChildRedirect($child['id'], $destination);
        self::assertSame($history, self::getContainer()->get(Connection::class)->fetchAllAssociative('SELECT * FROM public_address ORDER BY id'));
    }

    /** @return iterable<string, array{string, 'operator'|'settings'}> */
    public static function unavailableReplacements(): iterable
    {
        yield 'draft, operator failure' => ['draft', 'operator'];

        yield 'draft, settings failure' => ['draft', 'settings'];

        yield 'scheduled, settings failure' => ['scheduled', 'settings'];
    }

    /** @param 'operator'|'settings' $failure */
    #[DataProvider('unavailableReplacements')]
    public function testUnavailableSuccessorKeepsLivePredecessorUntilPublicCutover(string $state, string $failure): void
    {
        $this->stagingSet(false);
        self::assertSame('loaded', $this->load(false));
        $set = DemoSet::read($this->directory, 'mini');
        $old = $set->uuid('page', 'retired');
        $this->stagingSet(true);
        $file = $this->directory . '/mini/set.json';
        $manifest = json_decode((string) file_get_contents($file), true, 32, \JSON_THROW_ON_ERROR);
        $manifest['contents'][1]['status'] = 'draft' === $state ? 'draft' : 'published';
        $manifest['contents'][1]['daysAgo'] = 'scheduled' === $state ? -1 : 1;
        file_put_contents($file, json_encode($manifest, \JSON_THROW_ON_ERROR));
        $this->interruptedLoad($this->stageMatcher($failure));
        self::assertSame($old, $this->publicPageId('retired'));
        self::assertSame('retired', self::getContainer()->get(PageRoutes::class)->paths(true)[$old]['en']);
        self::assertSame('replaced', $this->load(true));
        self::assertSame($old, $this->publicPageId('retired'), 'Pruning must wait for a public successor.');
        self::assertSame('replaced', $this->load(true));
        self::assertSame($old, $this->publicPageId('retired'));
        $manifest['contents'][1]['status'] = 'published';
        $manifest['contents'][1]['daysAgo'] = 1;
        file_put_contents($file, json_encode($manifest, \JSON_THROW_ON_ERROR));
        self::assertSame('replaced', $this->load(true));
        self::assertSame($set->uuid('page', 'added'), $this->publicPageId('retired'));
        self::assertNull(self::getContainer()->get(PageStore::class)->get($old));
    }

    /** @param \Closure(string, array<array-key, mixed>): bool $matches */
    private function interruptedLoad(\Closure $matches): void
    {
        $failure = self::getContainer()->get(SetLoadFailure::class);
        $failure->arm($matches);

        try {
            $this->load(true);
            self::fail('The replacement must reach its injected write failure.');
        } catch (\RuntimeException $error) {
            self::assertInstanceOf(\LogicException::class, $error->getPrevious());
        } finally {
            $failure->disarm();
            self::getContainer()->get(ManagerRegistry::class)->resetManager();
        }
    }

    private function assertChildRedirect(string $id, string $destination): void
    {
        self::assertSame($id, $this->publicPageId($destination));
        $reader = self::getContainer()->get(ReadPages::class);
        self::assertSame('/en/' . $destination, $reader->resolve('en', 'parent/foreign')['redirectTo'] ?? null);
        self::assertSame($id, self::getContainer()->get(AddressHistory::class)->get('page', 'en', 'parent/foreign')?->owner);
    }
}
