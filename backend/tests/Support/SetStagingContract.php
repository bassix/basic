<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Blog\Application\BlogRepository;
use App\Core\Blog\Domain\Post;
use App\Core\Blog\Domain\PostTranslation;
use App\Core\Blog\Domain\Term;
use App\Core\Blog\Domain\TermTranslation;
use App\Core\Content\Application\Blocks\BlockStore;
use App\Core\Content\Application\ContentStore;
use App\Core\Content\Application\PageReader;
use App\Core\Content\Application\PageStore as V4PageStore;
use App\Core\Content\Application\TrustedPageWriter;
use App\Core\Content\Domain\Block;
use App\Core\Content\Domain\Content;
use App\Core\Content\Domain\Page;
use App\Core\Content\Domain\PageContent;
use App\Core\Content\Domain\PageTranslation;
use App\Core\Fixtures\DemoSet;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Trees;
use App\Core\Site\Application\NavigationStore;
use App\Core\Site\Application\PageStore;
use App\Core\Site\Application\ReadPages;
use App\Core\Site\Application\StructureEntries;
use App\Core\Site\Domain\ManagedPage;
use App\Core\Site\Domain\NavigationEntry;
use Doctrine\DBAL\Connection;
use Doctrine\Persistence\ManagerRegistry;
use PHPUnit\Framework\Attributes\DataProvider;
use Symfony\Component\Uid\Uuid;

/**
 * Failures at actual write stages retain live pages, stored links and operator placements; explicit retry converges.
 *
 * @phpstan-type SetLoadStage 'ownership'|'taxonomy'|'activity'|'content'|'structure'|'page'|'publication'|'operator'|'settings'|'prune'|'receipt'
 */
trait SetStagingContract
{
    /** @return iterable<string, array{SetLoadStage}> */
    public static function stages(): iterable
    {
        $stages = ['ownership', 'taxonomy', 'activity', 'content', 'structure', 'page', 'publication', 'operator', 'settings', 'prune', 'receipt'];

        foreach ($stages as $stage) {
            yield $stage => [$stage];
        }
    }

    /** @param SetLoadStage $stage */
    #[DataProvider('stages')]
    public function testWriteStageFailureRetainsPagesReferencesAndChildrenAndRetryConverges(string $stage): void
    {
        $this->stagingSet(false);
        self::assertSame('loaded', $this->load(false));
        $db = self::getContainer()->get(Connection::class);
        $parent = $this->pageIdentity('about');
        $contentQuery = $this->stagingV4()
            ? 'SELECT content_id FROM page_content WHERE page_id = ?'
            : 'SELECT content_id FROM managed_page WHERE id = ?';
        $linkContent = $db->fetchOne($contentQuery, [$parent['id']]);
        self::assertIsString($linkContent);
        $retired = $this->pageIdentity('retired');
        $child = $this->foreignPage($parent['entry']);
        $obsoleteContact = DemoSet::read($this->directory, 'mini')->uuid('contact', 'retired');
        $before = $this->publicPageId('about/foreign');
        self::assertSame($child['id'], $before);
        $this->stagingSet(true);
        $failure = self::getContainer()->get(SetLoadFailure::class);
        $failure->arm($this->stageMatcher($stage));

        try {
            $this->load(true);
            self::fail('Every selected stage must execute its injected database failure.');
        } catch (\RuntimeException $error) {
            self::assertInstanceOf(\LogicException::class, $error->getPrevious());
            self::assertStringContainsString('completed parts:', $error->getMessage());
        } finally {
            $failure->disarm();
            self::getContainer()->get(ManagerRegistry::class)->resetManager();
        }
        self::assertSame($parent, $this->pageIdentity('about'));
        self::assertSame($parent['id'], $this->publicPageId('about'));
        self::assertSame($child['id'], $this->publicPageId('about/foreign'));
        self::assertSame($parent['entry'], $db->fetchOne('SELECT parent_id FROM tree_node WHERE id = ?', [$child['entry']]));
        self::assertFalse($db->fetchOne('SELECT id FROM fixture_load WHERE id = ?', ['project-mini-operator']));
        $this->assertStoredPageReference($linkContent, $parent['id']);

        if (!\in_array($stage, ['prune', 'receipt'], true)) {
            self::assertNotFalse($db->fetchOne('SELECT id FROM contact_request WHERE id = ?', [$obsoleteContact]));
            $table = $this->stagingV4() ? 'page' : 'managed_page';
            self::assertNotFalse($db->fetchOne('SELECT id FROM ' . $table . ' WHERE id = ?', [$retired['id']]));
            $beforeCutover = $this->stagingV4() || !\in_array($stage, ['operator', 'settings'], true);

            if ($beforeCutover) {
                self::assertSame($retired['id'], $this->publicPageId('retired'));
            } else {
                self::assertNotSame('', $this->publicPageId('retired'));
            }
        }
        self::assertSame('replaced', $this->load(true));
        self::assertSame($parent, $this->pageIdentity('about'));
        self::assertSame($child['id'], $this->publicPageId('about/foreign'));
        $table = $this->stagingV4() ? 'page' : 'managed_page';
        self::assertFalse($db->fetchOne('SELECT id FROM ' . $table . ' WHERE id = ?', [$retired['id']]));
        self::assertFalse($db->fetchOne('SELECT id FROM contact_request WHERE id = ?', [$obsoleteContact]));
        self::assertNotSame('', $this->publicPageId('retired'));
        self::assertSame('Replacement Company', $this->stored()['legalName']);
        $state = $this->recoveryState();
        self::assertSame('unchanged', $this->load(false));
        self::assertSame('replaced', $this->load(true));
        self::assertSame($state, $this->recoveryState());
    }

    public function testMediaPreparationFailureKeepsOldBytesAndKeyUntilRetrySucceeds(): void
    {
        $this->gallery();
        self::assertSame('loaded', $this->load(false));
        $db = self::getContainer()->get(Connection::class);
        $old = $db->fetchAssociative('SELECT id,hash FROM media_asset WHERE asset_key = ?', ['demo-mini-picture']);
        self::assertNotFalse($old);
        $image = imagecreatetruecolor(32, 32);
        imagefill($image, 0, 0, (int) imagecolorallocate($image, 20, 80, 140));
        imagejpeg($image, $this->directory . '/mini/media/picture.jpg');
        $failure = self::getContainer()->get(SetLoadFailure::class);
        $failure->arm(static fn (string $sql): bool => str_starts_with($sql, 'INSERT INTO media_asset '));

        try {
            $this->load(true);
            self::fail('The replacement import must reach the injected media failure.');
        } catch (\RuntimeException $error) {
            self::assertStringContainsString('media', $error->getMessage());
        } finally {
            $failure->disarm();
            self::getContainer()->get(ManagerRegistry::class)->resetManager();
        }
        self::assertSame($old, $db->fetchAssociative('SELECT id,hash FROM media_asset WHERE asset_key = ?', ['demo-mini-picture']));
        self::assertNotSame('', $this->publicPageId('about'));
        self::assertSame('replaced', $this->load(true));
        $new = $db->fetchAssociative('SELECT id,hash FROM media_asset WHERE asset_key = ?', ['demo-mini-picture']);
        self::assertNotFalse($new);
        self::assertNotSame($old['id'], $new['id']);
        self::assertNotSame($old['hash'], $new['hash']);
        self::assertContains($db->fetchOne('SELECT trashed FROM media_asset WHERE id = ?', [$old['id']]), [1, true, '1', 't', 'true']);
        self::assertSame('unchanged', $this->load(false));
    }

    public function testTaxonomyUpdatesMatchingIdentitiesAndPrunesOnlyUnusedObsoleteTerms(): void
    {
        $this->manifest();
        $file = $this->directory . '/mini/set.json';
        $manifest = json_decode((string) file_get_contents($file), true, 32, \JSON_THROW_ON_ERROR);
        $manifest['terms'] = ['categories' => array_fill_keys(['kept', 'protected', 'obsolete'], array_fill(0, 7, 'Original'))];

        foreach ($manifest['terms']['categories'] as $key => &$names) {
            $names = array_fill(0, 7, ucfirst($key));
        }
        unset($names);
        file_put_contents($file, json_encode($manifest, \JSON_THROW_ON_ERROR));
        self::assertSame('loaded', $this->load(false));
        $set = DemoSet::read($this->directory, 'mini');
        $kept = $set->uuid('term', 'categories:kept');
        $protected = $set->uuid('term', 'categories:protected');
        $obsolete = $set->uuid('term', 'categories:obsolete');
        $child = Uuid::v7()->toRfc4122();
        $c = self::getContainer();
        $trees = $c->get(Trees::class);
        $trees->run(Term::TREE, function () use ($c, $trees, $protected, $child): void {
            $trees->insertChild(Term::TREE, $child, $protected);
            $c->get(BlogRepository::class)->saveTerm(new Term($child), [
                new TermTranslation(Uuid::v7()->toRfc4122(), $child, 'en', 'Operator category', 'operator-category'),
            ]);
        });
        $manifest['terms'] = ['categories' => ['kept' => array_fill(0, 7, 'Updated')]];
        file_put_contents($file, json_encode($manifest, \JSON_THROW_ON_ERROR));
        self::assertSame('replaced', $this->load(true));
        $db = $c->get(Connection::class);
        self::assertSame('Updated', $db->fetchOne('SELECT name FROM blog_term_translation WHERE term_id = ? AND locale = ?', [$kept, 'en']));
        self::assertFalse($db->fetchOne('SELECT id FROM blog_term WHERE id = ?', [$obsolete]));
        self::assertSame($protected, $db->fetchOne('SELECT parent_id FROM tree_node WHERE id = ?', [$child]));
        self::assertNotFalse($db->fetchOne('SELECT id FROM blog_term WHERE id = ?', [$protected]));
        self::assertSame('replaced', $this->load(true));
    }

    /**
     * @param SetLoadStage $stage
     *
     * @return \Closure(string, array<array-key, mixed>): bool
     */
    private function stageMatcher(string $stage): \Closure
    {
        $v4 = $this->stagingV4();
        $retiredContent = DemoSet::read($this->directory, 'mini')->uuid('content', 'retired');
        $prefix = match ($stage) {
            'ownership', 'receipt' => 'INSERT INTO fixture_load',
            'taxonomy'             => 'INSERT INTO blog_term',
            'activity'             => 'INSERT INTO contact_request',
            'content'              => $v4 ? 'UPDATE content SET' : 'INSERT INTO blog_post ',
            'structure'            => 'UPDATE navigation_entry SET',
            'page'                 => $v4 ? 'UPDATE page SET' : 'UPDATE managed_page SET',
            'publication'          => $v4 ? 'INSERT INTO page_snapshot' : 'INSERT INTO blog_post ',
            'operator'             => 'UPDATE operators SET',
            'settings'             => 'UPDATE settings SET',
            'prune'                => $v4 ? 'DELETE FROM content WHERE' : 'DELETE FROM blog_post WHERE',
        };

        return static function (string $sql, array $params) use ($stage, $prefix, $v4, $retiredContent): bool {
            if (!str_starts_with($sql, $prefix)) {
                return false;
            }

            if ('receipt' === $stage) {
                return \in_array('project-mini-operator', $params, true);
            }

            if ('ownership' === $stage) {
                return array_any($params, static fn (mixed $value): bool => \is_string($value) && str_starts_with($value, $v4 ? 'v4-' : 'v3-'));
            }

            if ('prune' === $stage && !$v4) {
                return \in_array($retiredContent, $params, true);
            }

            return true;
        };
    }

    private function stagingSet(bool $replacement): void
    {
        $operator = SetOperatorFixture::record();
        $operator['legalName'] = $replacement ? 'Replacement Company' : 'Original Company';
        $this->manifest($operator);
        $file = $this->directory . '/mini/set.json';
        $manifest = json_decode((string) file_get_contents($file), true, 32, \JSON_THROW_ON_ERROR);
        $key = $replacement ? 'added' : 'retired';
        $manifest['contents'][] = ['id' => $key, 'kind' => 'page', 'status' => 'published', 'daysAgo' => 1];
        $root = $replacement ? 'header' : 'footer';
        $manifest[$root][] = ['id' => $key, 'type' => 'page', 'content' => $key];

        if ($replacement) {
            $manifest['terms'] = ['tags' => ['new' => array_fill(0, 7, 'New tag')]];
            $manifest['settings'] = ['fontPreset' => 'serif'];
        }
        file_put_contents($file, json_encode($manifest, \JSON_THROW_ON_ERROR));
        $contact = [
            'id'      => 'kept',
            'name'    => $replacement ? 'Replacement contact' : 'Original contact',
            'email'   => 'kept@example.invalid',
            'subject' => 'Fictional request',
            'message' => 'Inert historical content.',
            'locale'  => 'en',
            'status'  => 'spam',
        ];
        $retiredContact = [...$contact, 'id' => 'retired', 'email' => 'retired@example.invalid'];
        $contacts = $replacement ? [$contact] : [$contact, $retiredContact];
        file_put_contents($this->directory . '/mini/activity.json', json_encode(['contacts' => $contacts], \JSON_THROW_ON_ERROR));
        $slug = $replacement ? 'retired' : $key;
        $text = ['title' => ucfirst($key), 'slug' => $slug, 'excerpt' => '', 'imageAlt' => ''];
        file_put_contents(
            $this->directory . '/mini/content/' . $key . '.en.md',
            "---\n" . json_encode($text, \JSON_THROW_ON_ERROR) . "\n---\nComplete content."
        );
        $block = [['type' => 'x-pagelink', 'shared' => ['target' => '{{page:about}}'], 'translations' => ['en' => ['heading' => 'About']]]];
        file_put_contents($this->directory . '/mini/content/about.blocks.json', json_encode($block, \JSON_THROW_ON_ERROR));

        if (!$replacement) {
            file_put_contents($this->directory . '/mini/content/retired.blocks.json', json_encode($block, \JSON_THROW_ON_ERROR));
        }
    }

    private function assertStoredPageReference(string $contentId, string $pageId): void
    {
        $blocks = self::getContainer()->get(BlockStore::class)->find($contentId);
        self::assertTrue(array_any($blocks, static fn (Block $block): bool => 'x-pagelink' === $block->type && $pageId === ($block->shared['target'] ?? null)));
    }

    /** @return array{id: string, entry: string} */
    private function pageIdentity(string $key): array
    {
        $db = self::getContainer()->get(Connection::class);

        if ($this->stagingV4()) {
            $row = $db->fetchAssociative('SELECT p.id,p.node_id FROM page p JOIN page_translation t ON t.page_id = p.id WHERE t.slug = ?', [$key]);

            if (false === $row) {
                throw new \LogicException('The set page must exist.');
            }

            return ['id' => (string) $row['id'], 'entry' => (string) $row['node_id']];
        }
        $set = DemoSet::read($this->directory, 'mini');

        return ['id' => $set->uuid('page', $key), 'entry' => $set->uuid('entry:nav:main', $key)];
    }

    /** @return array{id: string, entry: string} */
    private function foreignPage(string $parent): array
    {
        $c = self::getContainer();
        $id = Uuid::v7()->toRfc4122();
        $entryId = Uuid::v7()->toRfc4122();
        $contentId = Uuid::v7()->toRfc4122();
        $entry = new NavigationEntry($entryId, ['en' => 'Foreign'], 'managed', $id);

        if ($this->stagingV4()) {
            $content = new Content($contentId, 'Foreign', [new Block(Uuid::v7()->toRfc4122(), 'text', 1, [], ['en' => ['body' => 'Operator content.']])]);
            $c->get(ContentStore::class)->save($content, 0);
            $structure = $c->get(StructureEntries::class);
            $root = (string) $c->get(Connection::class)->fetchOne('SELECT tree_key FROM tree_node WHERE id = ?', [$parent]);
            $structure->run($root, function () use ($c, $structure, $root, $entry, $parent, $id, $contentId): void {
                $structure->createEntry($root, $entry, $parent, null);
                $c->get(V4PageStore::class)->save(new Page(
                    $id,
                    $entry->id,
                    [new PageTranslation('en', 'Foreign', 'foreign')],
                    [new PageContent($contentId)]
                ), 0);
            });
            $c->get(TrustedPageWriter::class)->language($id, 'en');
        } else {
            $blog = $c->get(BlogRepository::class);
            $blog->savePost(
                new Post($contentId, [], 'published', $c->get(Clock::class)->now(), kind: 'page'),
                [new PostTranslation(Uuid::v7()->toRfc4122(), $contentId, 'en', 'Foreign', 'foreign', '', 'Operator content.')]
            );
            $pages = $c->get(PageStore::class);
            $trees = $c->get(Trees::class);
            $pages->run(fn () => $trees->run('nav:main', function () use ($c, $pages, $trees, $entry, $parent, $id, $contentId): void {
                $pages->fence();
                $trees->insertChild('nav:main', $entry->id, $parent);
                $c->get(NavigationStore::class)->save($entry);
                $pages->save(new ManagedPage(
                    $id,
                    $entry->id,
                    'page',
                    ['en' => 'Foreign'],
                    ['en' => ['slug' => 'foreign', 'automatic' => false]],
                    $contentId
                ));
            }));
        }

        return ['id' => $id, 'entry' => $entryId];
    }

    private function publicPageId(string $path): string
    {
        if ($this->stagingV4()) {
            $page = self::getContainer()->get(PageReader::class)->byPath('en', $path);
            self::assertNotNull($page, $path . ' stays public.');

            return $page->id;
        }

        return (string) self::getContainer()->get(ReadPages::class)->resolve('en', $path)['id'];
    }

    private function stagingV4(): bool
    {
        return 'v4' === self::getContainer()->getParameter('app.content_model');
    }
}
